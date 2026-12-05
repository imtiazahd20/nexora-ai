import "server-only";
import { randomUUID } from "node:crypto";
import db from "@/lib/server/db";
import { rankPassages, type RankedPassage } from "@/lib/server/retrieval/lexical";
import { cosine, fromBuffer, toBuffer } from "@/lib/server/retrieval/embeddings";
import { fuseRankings, type Via } from "@/lib/server/retrieval/hybrid";
import { getEmbedder, embeddingInfo, localEmbedder } from "@/lib/server/embedder";
import type { Embedder } from "@/lib/server/retrieval/embeddings";
import { voteTotals, voteFactor } from "@/lib/server/retrieval/votes";
import { ROLES, ROLE_RANK, type Role } from "@/lib/permissions";

/**
 * Retriever interface used by chat, agents, teams and workflows. Today it is HYBRID: BM25 keyword
 * ranking + embedding (meaning) ranking merged with Reciprocal Rank Fusion, and it is
 * permission-aware: a person only gets passages from documents their role may open.
 * To move to pgvector later, replace the vector scoring inside `search`; callers do not change.
 */
export type HybridPassage = RankedPassage & { chunkId: string; via: Via };

export interface Retriever {
  search(args: { workspaceId: string; role: Role; query: string; limit?: number; publicOnly?: boolean }): Promise<HybridPassage[]>;
}

type Row = { chunkId: string; documentId: string; documentName: string; text: string; embedding: Buffer | null; embedModel: string | null };

function allowedAccess(role: Role) {
  return ROLES.filter(r => ROLE_RANK[r] <= ROLE_RANK[role]);
}

/** Embeds any passages that do not yet have an embedding from the current embedder. Safe to call often. */
export async function embedPending(workspaceId: string, max = 2000, embedder: Embedder = getEmbedder()): Promise<{ embedded: number; model: string }> {
  const rows = (await db.prepare(
    "SELECT id, text FROM chunks WHERE workspace_id = ? AND (embed_model IS NULL OR embed_model != ?) LIMIT ?"
  ).all(workspaceId, embedder.id, max)) as { id: string; text: string }[];
  if (!rows.length) return { embedded: 0, model: embedder.id };
  const vectors = await embedder.embed(rows.map(r => r.text));
  await db.transaction(async tx => {
    for (let i = 0; i < rows.length; i++) {
      await tx.prepare("UPDATE chunks SET embedding = ?, embed_model = ? WHERE id = ?").run(toBuffer(vectors[i]), embedder.id, rows[i].id);
    }
  });
  return { embedded: rows.length, model: embedder.id };
}

export async function searchStatus(workspaceId: string) {
  const info = embeddingInfo();
  const total = ((await db.prepare("SELECT COUNT(*) as c FROM chunks WHERE workspace_id = ?").get(workspaceId)) as { c: number }).c;
  const ready = ((await db.prepare("SELECT COUNT(*) as c FROM chunks WHERE workspace_id = ? AND embed_model = ?").get(workspaceId, info.id)) as { c: number }).c;
  return { model: info.id, kind: info.kind, passages: total, embedded: ready };
}

class HybridRetriever implements Retriever {
  async search({ workspaceId, role, query, limit = 5, publicOnly = false }: { workspaceId: string; role: Role; query: string; limit?: number; publicOnly?: boolean }) {
    const access = allowedAccess(role);
    const only = publicOnly ? " AND d.public_web = 1" : ""; // website chat: only documents an admin marked public
    const rows = (await db.prepare(
      `SELECT c.id as chunkId, c.document_id as documentId, d.name as documentName, c.text, c.embedding, c.embed_model as embedModel
         FROM chunks c JOIN documents d ON d.id = c.document_id
        WHERE c.workspace_id = ? AND d.access IN (${access.map(() => "?").join(",")})${only}`
    ).all(workspaceId, ...access)) as Row[];
    if (!rows.length) return [];

    const wide = { limit: 40, perDocument: 40, minRelativeScore: 0.12 };
    const keyword = rankPassages(query, rows, wide);

    let meaning: (Row & { score: number })[] = [];
    const semantic = async (embedder: Embedder) => {
      if (rows.some(r => r.embedModel !== embedder.id)) await embedPending(workspaceId, 2000, embedder);
      const fresh = (await db.prepare(
        `SELECT c.id as chunkId, c.embedding, c.embed_model as embedModel FROM chunks c JOIN documents d ON d.id = c.document_id
          WHERE c.workspace_id = ? AND d.access IN (${access.map(() => "?").join(",")})${only}`
      ).all(workspaceId, ...access)) as { chunkId: string; embedding: Buffer | null; embedModel: string | null }[];
      const vec = new Map(fresh.filter(f => f.embedding && f.embedModel === embedder.id).map(f => [f.chunkId, fromBuffer(f.embedding!)]));
      const [q] = await embedder.embed([query]);
      const minCos = embedder.id.startsWith("openai") ? 0.25 : 0.14;
      const scored = rows
        .map(r => ({ ...r, score: vec.has(r.chunkId) ? cosine(q, vec.get(r.chunkId)!) : 0 }))
        .filter(r => r.score >= minCos)
        .sort((a, b) => b.score - a.score);
      const top = scored[0]?.score || 0;
      return scored.filter(r => r.score >= top * 0.55).slice(0, 40);
    };
    try {
      meaning = await semantic(getEmbedder());
    } catch (error) {
      // The online embedding service failed (no internet, bad key, rate limit): fall back to the offline model.
      console.error("[retrieval] embedding service unavailable, using the offline model:", error instanceof Error ? error.message : error);
      try { meaning = await semantic(localEmbedder); } catch (e2) { console.error("[retrieval] semantic search unavailable:", e2 instanceof Error ? e2.message : e2); }
    }

    const votes = await voteTotals(workspaceId).catch(() => new Map<string, number>());
    const fused = fuseRankings(keyword, meaning)
      .map(r => ({ ...r, fused: r.fused * voteFactor(votes.get(r.documentId)) }))
      .sort((a, b) => b.fused - a.fused);
    if (!fused.length) return [];
    const best = fused[0].fused;
    const perDoc = new Map<string, number>();
    const out: HybridPassage[] = [];
    for (const r of fused) {
      if (r.fused < best * 0.25) break;
      const used = perDoc.get(r.documentId) || 0;
      if (used >= 2) continue;
      perDoc.set(r.documentId, used + 1);
      out.push({ chunkId: r.chunkId, documentId: r.documentId, documentName: r.documentName, text: r.text, via: r.via, score: Math.round((r.fused / best) * 1000) / 10 });
      if (out.length >= limit) break;
    }
    return out;
  }
}

/** Records each question (and how many passages it found) so admins can see what people look for and what is missing. */
class LoggedRetriever implements Retriever {
  private inner = new HybridRetriever();
  async search(args: { workspaceId: string; role: Role; query: string; limit?: number; publicOnly?: boolean }) {
    const results = await this.inner.search(args);
    const q = args.query.replace(/\s+/g, " ").trim().slice(0, 200);
    if (q) {
      // Awaited (not fire-and-forget): on serverless hosting, work left running after the response is frozen.
      try {
        await db.prepare("INSERT INTO search_log (id, workspace_id, query, results, created_at) VALUES (?, ?, ?, ?, ?)")
          .run(randomUUID(), args.workspaceId, q, results.length, new Date().toISOString());
      } catch (e) { console.error("[search_log] failed", e instanceof Error ? e.message : e); }
    }
    return results;
  }
}

export const retriever: Retriever = new LoggedRetriever();

export type Source = { id: string; name: string };

export function uniqueSources(passages: RankedPassage[]): Source[] {
  const seen = new Map<string, Source>();
  for (const p of passages) if (!seen.has(p.documentId)) seen.set(p.documentId, { id: p.documentId, name: p.documentName });
  return [...seen.values()];
}
