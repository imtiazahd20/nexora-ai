import "server-only";
import db from "@/lib/server/db";

/** Tables included in a workspace backup. Accounts, sessions, passwords and connector tokens are deliberately left out. */
const TABLES: { key: string; table: string }[] = [
  { key: "documents", table: "documents" },
  { key: "agents", table: "agents" },
  { key: "automations", table: "automations" },
  { key: "workflowSchedules", table: "workflow_schedules" },
  { key: "companyMemory", table: "company_memory" },
  { key: "tickets", table: "tickets" },
  { key: "settings", table: "workspace_settings" }
];

const DROP = new Set(["embedding", "embedding_model", "password_hash", "token", "secret"]);

/** Everything an admin would want to keep as a safety copy of one workspace, as plain JSON. */
export async function buildExport(workspaceId: string, exportedBy: string) {
  const out: Record<string, unknown> = { app: "NEXORA AI", version: 1, exportedAt: new Date().toISOString(), exportedBy, workspaceId };
  const counts: Record<string, number> = {};
  for (const t of TABLES) {
    let rows: Record<string, unknown>[] = [];
    try { rows = (await db.prepare(`SELECT * FROM ${t.table} WHERE workspace_id = ?`).all(workspaceId)) as Record<string, unknown>[]; } catch { rows = []; }
    rows = rows.map(r => Object.fromEntries(Object.entries(r).filter(([k]) => !DROP.has(k))));
    out[t.key] = rows; counts[t.key] = rows.length;
  }
  out.counts = counts;
  return out;
}
