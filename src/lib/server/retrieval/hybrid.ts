/**
 * Hybrid ranking: merges a keyword ranking (BM25) and a meaning ranking (embeddings) with
 * Reciprocal Rank Fusion. A passage that ranks well in either list rises; one that ranks well in
 * both rises most. Pure function so it is unit-tested directly.
 */
export type Via = "keyword" | "meaning" | "both";

export function fuseRankings<T extends { chunkId: string }>(
  keyword: T[], meaning: T[], k = 60
): (T & { fused: number; via: Via })[] {
  const table = new Map<string, { item: T; fused: number; kw: boolean; mn: boolean }>();
  keyword.forEach((item, rank) => {
    const e = table.get(item.chunkId) || { item, fused: 0, kw: false, mn: false };
    e.fused += 1 / (k + rank + 1); e.kw = true; table.set(item.chunkId, e);
  });
  meaning.forEach((item, rank) => {
    const e = table.get(item.chunkId) || { item, fused: 0, kw: false, mn: false };
    e.fused += 1 / (k + rank + 1); e.mn = true; table.set(item.chunkId, e);
  });
  return [...table.values()]
    .sort((a, b) => b.fused - a.fused)
    .map(e => ({ ...e.item, fused: e.fused, via: (e.kw && e.mn ? "both" : e.kw ? "keyword" : "meaning") as Via }));
}
