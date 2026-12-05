import "server-only";
import fs from "node:fs";
import path from "node:path";
import { config } from "@/lib/server/config";
import { chunkText } from "@/lib/server/retrieval/chunking";

/**
 * Storage layer. NEXORA runs on one of three databases, chosen by environment variables:
 *   - DATABASE_URL set            -> PostgreSQL (Supabase, for Vercel and other online hosting)
 *   - NEXORA_DB_DRIVER=pglite     -> in-process Postgres (used by the automated tests)
 *   - otherwise                   -> a local SQLite file (the double-click setup)
 * Every table carries `workspace_id`, so tenant isolation works the same on all of them.
 * Application SQL is written once, with `?` placeholders; this file adapts it to each database.
 */
export type Dialect = "sqlite" | "pg";
type Row = Record<string, unknown>;
type Result = { rows: Row[]; changes: number };

interface Executor {
  query(sql: string, params: unknown[]): Promise<Result>;
  exec(sql: string): Promise<void>;
}
interface Driver extends Executor {
  dialect: Dialect;
  transaction<T>(fn: (tx: Executor) => Promise<T>): Promise<T>;
}

export interface Statement {
  get(...params: unknown[]): Promise<unknown>;
  all(...params: unknown[]): Promise<unknown[]>;
  run(...params: unknown[]): Promise<{ changes: number }>;
}
export interface Queryable {
  prepare(sql: string): Statement;
}
export interface Database extends Queryable {
  dialect: Dialect;
  transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
}

/** Quote camelCase aliases (`as createdAt`) so Postgres keeps their capitals like SQLite does. */
function normalise(sql: string) {
  return sql.replace(/\bas\s+([a-z][a-z0-9]*[A-Z][A-Za-z0-9]*)\b/g, 'as "$1"');
}
function toPgPlaceholders(sql: string) {
  let n = 0;
  return sql.replace(/\?/g, () => `$${++n}`);
}
function clean(params: unknown[]) {
  return params.map(p => (p === undefined ? null : p));
}
function fixValues(rows: Row[]): Row[] {
  for (const row of rows) for (const k of Object.keys(row)) {
    const v = row[k];
    if (v instanceof Uint8Array && !Buffer.isBuffer(v)) row[k] = Buffer.from(v);
  }
  return rows;
}

async function sqliteDriver(): Promise<Driver> {
  const Database = (await import("better-sqlite3")).default;
  fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });
  const raw = new Database(config.dbPath);
  raw.pragma("journal_mode = WAL");
  raw.pragma("foreign_keys = ON");
  const run = (sql: string, params: unknown[]): Result => {
    const stmt = raw.prepare(sql);
    if (stmt.reader) return { rows: stmt.all(...(params as never[])) as Row[], changes: 0 };
    return { rows: [], changes: stmt.run(...(params as never[])).changes };
  };
  // One connection: while a transaction is open, other statements wait so they cannot join it by accident.
  let active: Promise<unknown> = Promise.resolve();
  const plain: Executor = {
    query: async (sql, params) => { await active.catch(() => undefined); return run(sql, params); },
    exec: async sql => { await active.catch(() => undefined); raw.exec(sql); }
  };
  return {
    dialect: "sqlite",
    ...plain,
    transaction: fn => {
      const task = active.catch(() => undefined).then(async () => {
        raw.exec("BEGIN");
        try {
          const out = await fn({ query: async (sql, params) => run(sql, params), exec: async sql => { raw.exec(sql); } });
          raw.exec("COMMIT");
          return out;
        } catch (err) { raw.exec("ROLLBACK"); throw err; }
      });
      active = task;
      return task;
    }
  };
}

async function pgDriver(url: string): Promise<Driver> {
  const pg = (await import("pg")).default;
  pg.types.setTypeParser(20, v => Number(v));      // COUNT(*) and other bigints
  pg.types.setTypeParser(1700, v => Number(v));    // numeric
  const local = /@(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(url);
  const pool = new pg.Pool({
    connectionString: url,
    max: Number(process.env.NEXORA_DB_POOL || 3),   // small: each serverless instance keeps its own pool
    ssl: local || process.env.NEXORA_DB_SSL === "off" ? undefined : { rejectUnauthorized: false },
    // A session that opens a transaction and then stalls must not hold locks for long (it would block everyone).
    idle_in_transaction_session_timeout: 20000
  });
  const exec = (target: { query: (...a: never[]) => Promise<unknown> }): Executor => ({
    query: async (sql, params) => {
      const r = await (target as unknown as import("pg").Pool).query(toPgPlaceholders(sql), clean(params));
      return { rows: fixValues(r.rows as Row[]), changes: r.rowCount ?? 0 };
    },
    exec: async sql => { await (target as unknown as import("pg").Pool).query(sql); }
  });
  return {
    dialect: "pg",
    ...exec(pool as never),
    transaction: async fn => {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const out = await fn(exec(client as never));
        await client.query("COMMIT");
        return out;
      } catch (err) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw err;
      } finally { client.release(); }
    }
  };
}

async function pgliteDriver(): Promise<Driver> {
  const { PGlite } = await import("@electric-sql/pglite");
  const dataDir = process.env.NEXORA_PGLITE_DIR;
  const lite = dataDir ? new PGlite(dataDir) : new PGlite();
  const wrap = (t: { query: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[]; affectedRows?: number }>; exec: (sql: string) => Promise<unknown> }): Executor => ({
    query: async (sql, params) => {
      const r = await t.query(toPgPlaceholders(sql), clean(params));
      return { rows: fixValues(r.rows as Row[]), changes: r.affectedRows ?? 0 };
    },
    exec: async sql => { await t.exec(sql); }
  });
  return {
    dialect: "pg",
    ...wrap(lite as never),
    transaction: fn => lite.transaction(tx => fn(wrap(tx as never)))
  };
}

const MIGRATION_LOCK = 727274;

async function hasColumn(x: Executor, dialect: Dialect, table: string, column: string) {
  if (dialect === "sqlite") {
    return (await x.query(`PRAGMA table_info(${table})`, [])).rows.some(c => c.name === column);
  }
  return false; // Postgres uses ADD COLUMN IF NOT EXISTS instead
}

async function addColumn(x: Executor & { dialect?: Dialect }, table: string, column: string, definition: string) {
  const dialect = x.dialect ?? "sqlite";
  const def = dialect === "pg" ? definition.replace(/\bBLOB\b/g, "BYTEA") : definition;
  if (dialect === "pg") {
    // ALTER TABLE takes a table-wide lock even when the column already exists, and that lock queues behind any open
    // transaction and then blocks every other query. Only alter when the column is really missing.
    const found = await x.query("SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ? AND column_name = ?", [table, column]);
    if (!found.rows.length) await x.exec(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${column} ${def}`);
    return;
  }
  if (!(await hasColumn(x, dialect, table, column))) await x.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${def}`);
}

async function migrate(driver: Driver) {
  await driver.transaction(async tx => {
    const x = Object.assign(tx, { dialect: driver.dialect });
    if (driver.dialect === "pg") await tx.query("SELECT pg_advisory_xact_lock(?)", [MIGRATION_LOCK]);
    await x.exec(`
  CREATE TABLE IF NOT EXISTS documents (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size INTEGER NOT NULL,
    content TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS agents (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    instructions TEXT NOT NULL,
    icon TEXT NOT NULL DEFAULT 'bot',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY(conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS workflow_runs (
    id TEXT PRIMARY KEY,
    workflow_name TEXT NOT NULL,
    status TEXT NOT NULL,
    input TEXT NOT NULL,
    output TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS chunks (
    id TEXT PRIMARY KEY,
    document_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL DEFAULT 'default',
    idx INTEGER NOT NULL,
    text TEXT NOT NULL,
    FOREIGN KEY(document_id) REFERENCES documents(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS workspaces (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS memberships (
    user_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL,
    role TEXT NOT NULL,
    PRIMARY KEY (user_id, workspace_id),
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY(workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS invites (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS workspace_settings (
    workspace_id TEXT PRIMARY KEY,
    brand_voice TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS doc_votes (
    workspace_id TEXT NOT NULL,
    document_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    vote INTEGER NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (document_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS search_log (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    query TEXT NOT NULL,
    results INTEGER NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS feedback (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    user_name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'idea',
    status TEXT NOT NULL DEFAULT 'new',
    body TEXT NOT NULL,
    mentions TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS agent_tests (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL,
    prompt TEXT NOT NULL,
    expect TEXT NOT NULL DEFAULT '',
    last_status TEXT NOT NULL DEFAULT '',
    last_run_at TEXT,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS user_memory (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    fact TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS company_memory (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    fact TEXT NOT NULL,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS tickets (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    user_name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'general',
    subject TEXT NOT NULL,
    body TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',
    priority TEXT NOT NULL DEFAULT 'normal',
    suggestion TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS service_catalog (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT 'general',
    priority TEXT NOT NULL DEFAULT 'normal',
    fields TEXT NOT NULL DEFAULT '[]',
    created_by_name TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS website_chat (
    workspace_id TEXT PRIMARY KEY,
    enabled INTEGER NOT NULL DEFAULT 0,
    widget_key TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT 'Ask us anything',
    welcome TEXT NOT NULL DEFAULT 'Hi! Ask me a question and I will answer from our public information.',
    window_start TEXT,
    window_count INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS ticket_replies (
    id TEXT PRIMARY KEY,
    ticket_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    user_name TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS ai_usage (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    user_id TEXT,
    feature TEXT NOT NULL,
    model TEXT NOT NULL,
    prompt_tokens INTEGER NOT NULL DEFAULT 0,
    completion_tokens INTEGER NOT NULL DEFAULT 0,
    estimated INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS automation_versions (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    automation_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    steps TEXT NOT NULL,
    saved_by TEXT,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS feedback_replies (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    feedback_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    user_name TEXT NOT NULL,
    body TEXT NOT NULL,
    mentions TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS feedback_likes (
    feedback_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    PRIMARY KEY (feedback_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    link TEXT NOT NULL DEFAULT '',
    read_at TEXT,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS audit_log (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    user_id TEXT,
    user_name TEXT,
    action TEXT NOT NULL,
    target TEXT NOT NULL DEFAULT '',
    detail TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS connections (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    connector_id TEXT NOT NULL,
    mode TEXT NOT NULL DEFAULT 'sandbox',
    status TEXT NOT NULL DEFAULT 'connected',
    connected_by TEXT,
    connected_at TEXT NOT NULL,
    last_sync_at TEXT,
    last_sync_summary TEXT NOT NULL DEFAULT '',
    UNIQUE(workspace_id, connector_id)
  );
  CREATE TABLE IF NOT EXISTS connector_actions (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    connector_id TEXT NOT NULL,
    action TEXT NOT NULL,
    params TEXT NOT NULL DEFAULT '{}',
    result TEXT NOT NULL DEFAULT '{}',
    mode TEXT NOT NULL DEFAULT 'sandbox',
    approval_id TEXT,
    created_by TEXT,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS approvals (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    summary TEXT NOT NULL DEFAULT '',
    payload TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'pending',
    source_type TEXT NOT NULL DEFAULT '',
    source_id TEXT NOT NULL DEFAULT '',
    requested_by TEXT,
    decided_by TEXT,
    decision_note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    decided_at TEXT
  );
  CREATE TABLE IF NOT EXISTS workflow_schedules (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    workflow_key TEXT NOT NULL,
    workflow_name TEXT NOT NULL DEFAULT '',
    input TEXT NOT NULL,
    created_by TEXT NOT NULL,
    created_by_name TEXT NOT NULL DEFAULT '',
    last_run_at TEXT,
    last_status TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS workflow_hooks (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    workflow_key TEXT NOT NULL,
    workflow_name TEXT NOT NULL DEFAULT '',
    token_hash TEXT NOT NULL UNIQUE,
    created_by TEXT NOT NULL,
    created_by_name TEXT NOT NULL DEFAULT '',
    last_run_at TEXT,
    last_status TEXT NOT NULL DEFAULT '',
    window_start TEXT,
    window_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS automations (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    steps TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS orchestration_runs (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    goal TEXT NOT NULL,
    status TEXT NOT NULL,
    plan TEXT NOT NULL DEFAULT '[]',
    trace TEXT NOT NULL DEFAULT '[]',
    output TEXT NOT NULL DEFAULT '',
    sources TEXT NOT NULL DEFAULT '[]',
    duration_ms INTEGER,
    created_by TEXT,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS agent_runs (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL DEFAULT 'default',
    task TEXT NOT NULL,
    output TEXT NOT NULL,
    status TEXT NOT NULL,
    sources TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    FOREIGN KEY(agent_id) REFERENCES agents(id) ON DELETE CASCADE
  );
  `);

    // Additive migrations, safe on databases created by the original MVP.
    for (const table of ["documents", "agents", "conversations", "workflow_runs"]) {
      await addColumn(x, table, "workspace_id", "TEXT NOT NULL DEFAULT 'default'");
  }
  await addColumn(x, "documents", "file_path", "TEXT");
  await addColumn(x, "documents", "source", "TEXT NOT NULL DEFAULT 'upload'");
  await addColumn(x, "documents", "folder", "TEXT NOT NULL DEFAULT ''");
  await addColumn(x, "documents", "public_web", "INTEGER NOT NULL DEFAULT 0");
  await addColumn(x, "documents", "owner", "TEXT NOT NULL DEFAULT ''");
  await addColumn(x, "documents", "verified_at", "TEXT");
  await addColumn(x, "documents", "verified_by", "TEXT");
  await addColumn(x, "documents", "review_by", "TEXT");
  await addColumn(x, "workspace_settings", "blocked_terms", "TEXT NOT NULL DEFAULT ''");
  await addColumn(x, "workspace_settings", "dlp_mode", "TEXT NOT NULL DEFAULT 'off'");
  await addColumn(x, "workspace_settings", "approved_templates", "TEXT NOT NULL DEFAULT ''");
  await addColumn(x, "workspace_settings", "routing", "TEXT NOT NULL DEFAULT 'off'");
  await addColumn(x, "agents", "status", "TEXT NOT NULL DEFAULT 'active'");
  await addColumn(x, "agent_runs", "trace", "TEXT NOT NULL DEFAULT '{}'");
  await addColumn(x, "automations", "version", "INTEGER NOT NULL DEFAULT 1");
  await addColumn(x, "automations", "access", "TEXT NOT NULL DEFAULT 'viewer'");
  await addColumn(x, "agents", "access", "TEXT NOT NULL DEFAULT 'viewer'");
  await addColumn(x, "agents", "use_knowledge", "INTEGER NOT NULL DEFAULT 1");
  await addColumn(x, "agents", "use_tools", "INTEGER NOT NULL DEFAULT 0");
  await addColumn(x, "messages", "sources", "TEXT NOT NULL DEFAULT '[]'");
  await addColumn(x, "workflow_runs", "workflow_key", "TEXT");
  await addColumn(x, "workflow_runs", "sources", "TEXT NOT NULL DEFAULT '[]'");
  await addColumn(x, "workflow_runs", "steps", "TEXT NOT NULL DEFAULT '[]'");
  await addColumn(x, "workflow_runs", "duration_ms", "INTEGER");
  await addColumn(x, "workflow_runs", "state", "TEXT NOT NULL DEFAULT '{}'");
  await addColumn(x, "workflow_runs", "created_by", "TEXT");
  await addColumn(x, "documents", "access", "TEXT NOT NULL DEFAULT 'viewer'");
  await addColumn(x, "documents", "external_id", "TEXT");
  await addColumn(x, "documents", "content_hash", "TEXT");
  await addColumn(x, "chunks", "embedding", "BLOB");
  await addColumn(x, "chunks", "embed_model", "TEXT");
  await addColumn(x, "conversations", "user_id", "TEXT");
  await addColumn(x, "agents", "role_hint", "TEXT NOT NULL DEFAULT ''");


    await x.exec(`
  CREATE INDEX IF NOT EXISTS idx_chunks_doc ON chunks(document_id);
  CREATE INDEX IF NOT EXISTS idx_chunks_ws ON chunks(workspace_id);
  CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_agent_runs_agent ON agent_runs(agent_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_audit_ws ON audit_log(workspace_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_approvals_ws ON approvals(workspace_id, status, created_at);
  CREATE INDEX IF NOT EXISTS idx_docs_ext ON documents(workspace_id, source, external_id);
  `);

    // Documents uploaded with the original MVP have no chunks yet: index them once.
    const unindexed = (await tx.query(
      normalise("SELECT id, workspace_id as workspaceId, content FROM documents WHERE id NOT IN (SELECT DISTINCT document_id FROM chunks)"), []
    )).rows as { id: string; workspaceId: string; content: string }[];
    for (const doc of unindexed) {
      const parts = chunkText(doc.content);
      for (let idx = 0; idx < parts.length; idx++) {
        await tx.query("INSERT INTO chunks (id, document_id, workspace_id, idx, text) VALUES (?, ?, ?, ?, ?)", [`${doc.id}:${idx}`, doc.id, doc.workspaceId, idx, parts[idx]]);
      }
    }
  });
}

function build(driver: Driver, ready: Promise<void>): Database {
  const statement = (target: () => Promise<Executor>, sql: string): Statement => {
    const text = normalise(sql);
    const exec = async (params: unknown[]) => (await target()).query(text, params);
    return {
      get: async (...p) => (await exec(p)).rows[0],
      all: async (...p) => (await exec(p)).rows,
      run: async (...p) => ({ changes: (await exec(p)).changes })
    };
  };
  return {
    dialect: driver.dialect,
    prepare: sql => statement(async () => { await ready; return driver; }, sql),
    transaction: async fn => {
      await ready;
      return driver.transaction(tx => fn({ prepare: sql => statement(async () => tx, sql) }));
    }
  };
}

function open(): Database {
  const url = process.env.DATABASE_URL?.trim();
  const driverName = process.env.NEXORA_DB_DRIVER?.trim().toLowerCase();
  const driverPromise = url ? pgDriver(url) : driverName === "pglite" ? pgliteDriver() : sqliteDriver();
  let resolved: Driver | undefined;
  const ready = driverPromise.then(async d => { await migrate(d); resolved = d; });
  ready.catch(() => undefined); // surfaced on the first query instead of crashing at import time
  const lazy: Driver = {
    get dialect() { return (resolved?.dialect ?? (url || driverName === "pglite" ? "pg" : "sqlite")) as Dialect; },
    query: async (sql, params) => { await ready; return resolved!.query(sql, params); },
    exec: async sql => { await ready; return resolved!.exec(sql); },
    transaction: async fn => { await ready; return resolved!.transaction(fn); }
  };
  return build(lazy, ready);
}

const globalForDb = globalThis as unknown as { __nexoraDb?: Database };
const db = globalForDb.__nexoraDb ?? (globalForDb.__nexoraDb = open());

export default db;

export function parseJsonArray<T = string>(value: unknown): T[] {
  try {
    const parsed = JSON.parse(String(value ?? "[]"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
