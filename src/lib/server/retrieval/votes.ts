import "server-only";
import db from "@/lib/server/db";

/** Net helpful/not-helpful score per document (one vote per person per document). */
export async function voteTotals(workspaceId: string): Promise<Map<string, number>> {
  const rows = (await db.prepare("SELECT document_id as id, SUM(vote) as total FROM doc_votes WHERE workspace_id = ? GROUP BY document_id").all(workspaceId)) as { id: string; total: number | string }[];
  return new Map(rows.map(r => [r.id, Number(r.total)]));
}

/** Each net vote nudges a document's ranking by 8% (capped at ±5 votes), so feedback tunes search without overriding relevance. */
export function voteFactor(total: number | undefined): number {
  const t = Math.max(-5, Math.min(5, total || 0));
  return 1 + 0.08 * t;
}
