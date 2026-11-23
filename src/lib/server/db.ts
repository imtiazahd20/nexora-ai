import "server-only";
import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { config } from "@/lib/server/config";
import { chunkText } from "@/lib/server/retrieval/chunking";

/**
 * SQLite storage for the local MVP. Every table carries `workspace_id` so the same schema can be
 * moved to Postgres (+ pgvector) with tenant isolation later without reshaping the data.
 */
fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });

const globalForDb = globalThis as unknown as { __nexoraDb?: Database.Database };

function open() {
  const db = new Database(config.dbPath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  migrate(db);
  return db;
}

function hasColumn(db: Database.Database, table: string, column: string) {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).some(c => c.name === column);
}

function addColumn(db: Database.Database, table: string, column: string, definition: string) {
  if (!hasColumn(db, table, column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

function migrate(db: Database.Database) {
  db.exec(`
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
    addColumn(db, table, "workspace_id", "TEXT NOT NULL DEFAULT 'default'");
  }
  addColumn(db, "documents", "file_path", "TEXT");
  addColumn(db, "documents", "source", "TEXT NOT NULL DEFAULT 'upload'");
  addColumn(db, "agents", "use_knowledge", "INTEGER NOT NULL DEFAULT 1");
  addColumn(db, "messages", "sources", "TEXT NOT NULL DEFAULT '[]'");
  addColumn(db, "workflow_runs", "workflow_key", "TEXT");
  addColumn(db, "workflow_runs", "sources", "TEXT NOT NULL DEFAULT '[]'");
  addColumn(db, "workflow_runs", "steps", "TEXT NOT NULL DEFAULT '[]'");
  addColumn(db, "workflow_runs", "duration_ms", "INTEGER");
  addColumn(db, "workflow_runs", "state", "TEXT NOT NULL DEFAULT '{}'");
  addColumn(db, "workflow_runs", "created_by", "TEXT");
  addColumn(db, "documents", "access", "TEXT NOT NULL DEFAULT 'viewer'");
  addColumn(db, "documents", "external_id", "TEXT");
  addColumn(db, "documents", "content_hash", "TEXT");
  addColumn(db, "chunks", "embedding", "BLOB");
  addColumn(db, "chunks", "embed_model", "TEXT");
  addColumn(db, "conversations", "user_id", "TEXT");
  addColumn(db, "agents", "role_hint", "TEXT NOT NULL DEFAULT ''");

  db.exec(`
  CREATE INDEX IF NOT EXISTS idx_chunks_doc ON chunks(document_id);
  CREATE INDEX IF NOT EXISTS idx_chunks_ws ON chunks(workspace_id);
  CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_agent_runs_agent ON agent_runs(agent_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_audit_ws ON audit_log(workspace_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_approvals_ws ON approvals(workspace_id, status, created_at);
  CREATE INDEX IF NOT EXISTS idx_docs_ext ON documents(workspace_id, source, external_id);
  `);

  // Documents uploaded with the original MVP have no chunks yet: index them once.
  const unindexed = db.prepare(
    "SELECT id, workspace_id as workspaceId, content FROM documents WHERE id NOT IN (SELECT DISTINCT document_id FROM chunks)"
  ).all() as { id: string; workspaceId: string; content: string }[];
  if (unindexed.length) {
    const insert = db.prepare("INSERT INTO chunks (id, document_id, workspace_id, idx, text) VALUES (?, ?, ?, ?, ?)");
    db.transaction(() => {
      for (const doc of unindexed) {
        chunkText(doc.content).forEach((text, idx) => insert.run(`${doc.id}:${idx}`, doc.id, doc.workspaceId, idx, text));
      }
    })();
  }
}

const db = globalForDb.__nexoraDb ?? open();
if (process.env.NODE_ENV !== "production") globalForDb.__nexoraDb = db;

export default db;

export function parseJsonArray<T = string>(value: unknown): T[] {
  try {
    const parsed = JSON.parse(String(value ?? "[]"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
