import "server-only";
import db from "@/lib/server/db";
import { retriever } from "@/lib/server/retrieval";
import { kindOf, type Kind } from "@/lib/everywhere-kinds";
import type { Role } from "@/lib/permissions";

export type EverywhereHit = { documentId: string; name: string; source: string; kind: Kind; score: number; via: string; snippet: string };

/**
 * One search across everything NEXORA knows: uploaded files plus what was synced from connected tools
 * (email, calendar, chat, tickets, CRM, files). It reuses the permission-aware retriever, so people only see
 * what their role allows. Results are grouped by item (best passage per item).
 */
export async function searchEverywhere(args: { workspaceId: string; role: Role; query: string; kind?: Kind | "all"; limit?: number }): Promise<EverywhereHit[]> {
  const raw = await retriever.search({ workspaceId: args.workspaceId, role: args.role, query: args.query, limit: 60 });
  if (!raw.length) return [];
  const ids = [...new Set(raw.map(r => r.documentId))];
  const rows = (await db.prepare(`SELECT id, source FROM documents WHERE workspace_id = ? AND id IN (${ids.map(() => "?").join(",")})`).all(args.workspaceId, ...ids)) as { id: string; source: string }[];
  const source = new Map(rows.map(r => [r.id, r.source]));
  const seen = new Set<string>();
  const hits: EverywhereHit[] = [];
  for (const r of raw) {
    if (seen.has(r.documentId)) continue;
    seen.add(r.documentId);
    const src = source.get(r.documentId) || "upload";
    const kind = kindOf(src, r.documentName);
    if (args.kind && args.kind !== "all" && kind !== args.kind) continue;
    hits.push({ documentId: r.documentId, name: r.documentName, source: src, kind, score: r.score, via: r.via, snippet: r.text.replace(/\s+/g, " ").slice(0, 320) });
    if (hits.length >= (args.limit || 12)) break;
  }
  return hits;
}
