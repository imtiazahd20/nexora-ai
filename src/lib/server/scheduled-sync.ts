import "server-only";
import crypto from "node:crypto";
import db from "@/lib/server/db";
import { sync } from "@/lib/server/connectors/service";

/** True when the caller sent `Authorization: Bearer <CRON_SECRET>` (Vercel Cron does this automatically once CRON_SECRET is set). */
export function cronAuthorized(header: string | null, secret = process.env.CRON_SECRET || ""): boolean {
  if (!secret || secret.length < 16 || !header?.startsWith("Bearer ")) return false;
  const a = Buffer.from(header.slice(7));
  const b = Buffer.from(secret);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Re-syncs every connected connector in every workspace; one failure never stops the rest. */
export async function syncAllConnectors() {
  const rows = (await db.prepare("SELECT workspace_id as workspaceId, connector_id as connectorId FROM connections WHERE status = 'connected'").all()) as { workspaceId: string; connectorId: string }[];
  const results: { workspaceId: string; connectorId: string; ok: boolean; detail: string }[] = [];
  for (const r of rows) {
    try {
      const out = await sync({ workspaceId: r.workspaceId, userId: "system", userName: "Scheduled sync", email: "", role: "admin" }, r.connectorId);
      results.push({ ...r, ok: true, detail: `+${out.added} new, ${out.updated} updated, ${out.removed} removed` });
    } catch (e) {
      results.push({ ...r, ok: false, detail: e instanceof Error ? e.message : "failed" });
    }
  }
  return results;
}
