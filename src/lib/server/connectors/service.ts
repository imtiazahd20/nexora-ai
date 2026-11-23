import "server-only";
import crypto, { randomUUID } from "node:crypto";
import db from "@/lib/server/db";
import { chunkText } from "@/lib/server/retrieval/chunking";
import { embedPending } from "@/lib/server/retrieval";
import { catalog, getDriver } from "@/lib/server/connectors";
import type { SampleItem } from "@/lib/server/connectors/samples";
import type { Connector } from "@/lib/types";
import { audit, type RequestContext } from "@/lib/server/workspace";
import { HttpError } from "@/lib/server/http";

type ConnRow = { connector_id: string; mode: string; status: string; connected_at: string; last_sync_at: string | null; last_sync_summary: string };

export async function listConnectors(workspaceId: string): Promise<Connector[]> {
  const rows = (await db.prepare("SELECT connector_id, mode, status, connected_at, last_sync_at, last_sync_summary FROM connections WHERE workspace_id = ?").all(workspaceId)) as ConnRow[];
  return Promise.all(catalog().map(async c => {
    const driver = getDriver(c.id);
    const conn = rows.find(r => r.connector_id === c.id && r.status === "connected");
    const docs = ((await db.prepare("SELECT COUNT(*) as n FROM documents WHERE workspace_id = ? AND source = ?").get(workspaceId, c.id)) as { n: number }).n;
    return {
      ...c,
      status: conn ? "connected" : driver ? "available" : "planned",
      mode: driver?.mode, connectedAt: conn?.connected_at, lastSyncAt: conn?.last_sync_at || undefined,
      lastSyncSummary: conn?.last_sync_summary || undefined, documents: docs,
      actions: (driver?.actions || []).map(a => ({ id: a.id, label: a.label, description: a.description, fields: a.fields }))
    } as Connector;
  }));
}

async function requireConnected(workspaceId: string, connectorId: string) {
  const driver = getDriver(connectorId);
  if (!driver) throw new HttpError("That connector is not available yet.", 404);
  const conn = (await db.prepare("SELECT 1 FROM connections WHERE workspace_id = ? AND connector_id = ? AND status = 'connected'").get(workspaceId, connectorId));
  if (!conn) throw new HttpError("Connect this tool first.", 409);
  return driver;
}

export async function connect(ctx: RequestContext, connectorId: string) {
  const driver = getDriver(connectorId);
  if (!driver) throw new HttpError("That connector is not available yet.", 404);
  (await db.prepare(
    `INSERT INTO connections (id, workspace_id, connector_id, mode, status, connected_by, connected_at)
     VALUES (?, ?, ?, ?, 'connected', ?, ?)
     ON CONFLICT(workspace_id, connector_id) DO UPDATE SET status = 'connected', mode = excluded.mode, connected_by = excluded.connected_by, connected_at = excluded.connected_at`
  ).run(randomUUID(), ctx.workspaceId, connectorId, driver.mode, ctx.userId, new Date().toISOString()));
  (await audit(ctx, "connector.connected", connectorId, `${driver.mode} mode`));
}

export async function disconnect(ctx: RequestContext, connectorId: string) {
  (await db.prepare("UPDATE connections SET status = 'disconnected' WHERE workspace_id = ? AND connector_id = ?").run(ctx.workspaceId, connectorId));
  // Disconnecting removes the knowledge that came from this tool.
  const docs = (await db.prepare("DELETE FROM documents WHERE workspace_id = ? AND source = ?").run(ctx.workspaceId, connectorId));
  (await audit(ctx, "connector.disconnected", connectorId, `${docs.changes} indexed items removed`));
  return docs.changes;
}

const hash = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

/** Pulls the driver's snapshot into the Knowledge hub: adds new items, updates changed ones, removes vanished ones. */
export async function sync(ctx: RequestContext, connectorId: string) {
  const driver = (await requireConnected(ctx.workspaceId, connectorId));
  const created = ((await db.prepare("SELECT id, action, params, result FROM connector_actions WHERE workspace_id = ? AND connector_id = ? ORDER BY created_at").all(ctx.workspaceId, connectorId)) as { id: string; action: string; params: string; result: string }[])
    .map((a): SampleItem => {
      const params = JSON.parse(a.params) as Record<string, string>; const result = JSON.parse(a.result) as { id: string; summary: string };
      return { externalId: `action-${a.id}`, access: "viewer", title: `Created via NEXORA · ${result.summary}`, body: `${result.id}\n${Object.entries(params).map(([k, v]) => `${k}: ${v}`).join("\n")}` };
    });
  const items = await driver.sync({ workspaceId: ctx.workspaceId, created });
  const label = catalog().find(c => c.id === connectorId)?.name || connectorId;
  const existing = (await db.prepare("SELECT id, external_id as externalId, content_hash as contentHash FROM documents WHERE workspace_id = ? AND source = ?").all(ctx.workspaceId, connectorId)) as { id: string; externalId: string; contentHash: string }[];
  const byExt = new Map(existing.map(e => [e.externalId, e]));
  const seen = new Set<string>();
  let added = 0, updated = 0, removed = 0;
  await db.transaction(async tx => {
    for (const item of items) {
      seen.add(item.externalId);
      const name = `[${label}] ${item.title}`.slice(0, 200);
      const content = `${item.title}\n\n${item.body}`;
      const h = hash(`${item.access}|${content}`);
      const prev = byExt.get(item.externalId);
      if (prev && prev.contentHash === h) continue;
      let id = prev?.id;
      if (prev) {
        (await tx.prepare("DELETE FROM chunks WHERE document_id = ?").run(prev.id));
        (await tx.prepare("UPDATE documents SET name = ?, content = ?, size = ?, access = ?, content_hash = ? WHERE id = ?").run(name, content, Buffer.byteLength(content), item.access, h, prev.id));
        updated++;
      } else {
        id = randomUUID();
        (await tx.prepare("INSERT INTO documents (id, workspace_id, name, mime_type, size, content, source, external_id, content_hash, access, created_at) VALUES (?, ?, ?, 'text/markdown', ?, ?, ?, ?, ?, ?, ?)")
          .run(id, ctx.workspaceId, name, Buffer.byteLength(content), content, connectorId, item.externalId, h, item.access, new Date().toISOString()));
        added++;
      }
      const parts = chunkText(content);
      for (let idx = 0; idx < parts.length; idx++) await tx.prepare("INSERT INTO chunks (id, document_id, workspace_id, idx, text) VALUES (?, ?, ?, ?, ?)").run(`${id}:${idx}`, id, ctx.workspaceId, idx, parts[idx]);
    }
    for (const e of existing) {
      if (!seen.has(e.externalId)) { (await tx.prepare("DELETE FROM documents WHERE id = ?").run(e.id)); removed++; }
    }
    const summary = `${items.length} items · +${added} new · ${updated} updated · ${removed} removed`;
    (await tx.prepare("UPDATE connections SET last_sync_at = ?, last_sync_summary = ? WHERE workspace_id = ? AND connector_id = ?").run(new Date().toISOString(), summary, ctx.workspaceId, connectorId));
  });
  await embedPending(ctx.workspaceId).catch(e => console.error("[connectors] embedding failed", e instanceof Error ? e.message : e));
  (await audit(ctx, "connector.synced", connectorId, `+${added} new, ${updated} updated, ${removed} removed`));
  return { total: items.length, added, updated, removed };
}

/** Executes an action. Only called after a human approval. Sandbox drivers write to a local log, never to a real system. */
export async function executeAction(ctx: Pick<RequestContext, "workspaceId" | "userId" | "userName">, args: { connectorId: string; actionId: string; params: Record<string, string>; approvalId?: string }) {
  const driver = (await requireConnected(ctx.workspaceId, args.connectorId));
  const spec = driver.actions.find(a => a.id === args.actionId);
  if (!spec) throw new HttpError("Unknown action.", 400);
  const missing = spec.fields.filter(f => !String(args.params[f.name] || "").trim());
  if (missing.length) throw new HttpError(`Fill in: ${missing.map(m => m.label).join(", ")}.`, 400);
  const result = await driver.runAction(args.actionId, args.params);
  (await db.prepare("INSERT INTO connector_actions (id, workspace_id, connector_id, action, params, result, mode, approval_id, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(randomUUID(), ctx.workspaceId, args.connectorId, args.actionId, JSON.stringify(args.params), JSON.stringify(result), driver.mode, args.approvalId || null, ctx.userId, new Date().toISOString()));
  (await audit(ctx, "connector.action_executed", `${args.connectorId}.${args.actionId}`, `${driver.mode}: ${result.id}`));
  return { ...result, mode: driver.mode };
}

export async function actionLog(workspaceId: string) {
  return ((await db.prepare("SELECT id, connector_id as connectorId, action, params, result, mode, created_at as createdAt FROM connector_actions WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 30").all(workspaceId)) as { params: string; result: string }[])
    .map(r => ({ ...r, params: JSON.parse(r.params), result: JSON.parse(r.result) }));
}

export function fieldsFor(connectorId: string, actionId: string) {
  return getDriver(connectorId)?.actions.find(a => a.id === actionId);
}
