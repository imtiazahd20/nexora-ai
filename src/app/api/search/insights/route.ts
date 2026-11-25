import { NextResponse } from "next/server";
import db from "@/lib/server/db";
import { guarded } from "@/lib/server/workspace";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Row = { query: string; results: number; createdAt: string };

/** Admin-only: what people searched for in the last 30 days, and which questions found nothing. */
export const GET = guarded("manage", async (_request, ctx) => {
  const day = 86_400_000;
  await db.prepare("DELETE FROM search_log WHERE created_at < ?").run(new Date(Date.now() - 90 * day).toISOString());
  const rows = (await db.prepare("SELECT query, results, created_at as createdAt FROM search_log WHERE workspace_id = ? AND created_at >= ? ORDER BY created_at DESC LIMIT 5000")
    .all(ctx.workspaceId, new Date(Date.now() - 30 * day).toISOString())) as Row[];
  const group = (list: Row[]) => {
    const map = new Map<string, { query: string; count: number; last: string }>();
    for (const r of list) {
      const key = r.query.toLowerCase();
      const g = map.get(key);
      if (g) g.count++; else map.set(key, { query: r.query, count: 1, last: r.createdAt });
    }
    return [...map.values()].sort((a, b) => b.count - a.count || (a.last < b.last ? 1 : -1)).slice(0, 8);
  };
  const empty = rows.filter(r => r.results === 0);
  return NextResponse.json({
    total: rows.length, withoutResults: empty.length,
    averagePassages: rows.length ? Math.round((rows.reduce((a, r) => a + r.results, 0) / rows.length) * 10) / 10 : 0,
    top: group(rows), missing: group(empty)
  });
});
