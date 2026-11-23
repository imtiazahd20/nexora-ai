/**
 * Lexical ranking with BM25 — the standard keyword-search scoring used by search engines.
 * Improvements over the original MVP scorer:
 *  - common words ("what", "the", "per") are ignored, so they no longer pull in unrelated documents
 *  - rare, specific words count more than frequent ones (IDF weighting)
 *  - long passages do not win just because they are long (length normalization)
 *  - works for non-English letters (Unicode-aware tokenizer)
 * Pure functions — no I/O — so they are unit-tested directly.
 */

const STOP_WORDS = new Set(
  ("a an and are as at be been but by can could did do does for from had has have how i if in into is it its " +
   "me my of on or our per please should so than that the their them then there these they this to us was we " +
   "were what when where which who whom why will with would you your about tell give show find any all also " +
   "much many more most some such only own same just very")
    .split(" ")
);

export function tokenize(text: string): string[] {
  return (text.toLowerCase().normalize("NFKC").match(/[\p{L}\p{M}\p{N}]+/gu) || [])
    .filter(t => (t.length > 1 || /\d/.test(t)) && !STOP_WORDS.has(t))
    .map(stem);
}

/** Very light stemming so "policies" matches "policy" and "rotated" matches "rotate". */
export function stem(t: string): string {
  if (t.length <= 4 || /\d/.test(t)) return t;
  let s = t;
  if (s.endsWith("ies")) s = s.slice(0, -3) + "y";
  else if (s.endsWith("sses")) s = s.slice(0, -2);
  else if (s.endsWith("ing") && s.length > 6) s = s.slice(0, -3);
  else if (s.endsWith("ed") && s.length > 5) s = s.slice(0, -2);
  else if (s.endsWith("s") && !/(ss|us|is)$/.test(s)) s = s.slice(0, -1);
  if (s.endsWith("e") && s.length > 4) s = s.slice(0, -1);
  return s;
}

export type Passage = { documentId: string; documentName: string; text: string };
export type RankedPassage = Passage & { score: number };

export function rankPassages<T extends Passage>(
  query: string,
  passages: T[],
  opts: { limit?: number; perDocument?: number; minRelativeScore?: number } = {}
): (T & { score: number })[] {
  const { limit = 5, perDocument = 2, minRelativeScore = 0.3 } = opts;
  const queryTerms = [...new Set(tokenize(query))];
  if (!queryTerms.length || !passages.length) return [];

  const k1 = 1.2, b = 0.75;
  const docs = passages.map(p => {
    const tokens = tokenize(`${p.documentName.replace(/\.[a-z0-9]+$/i, "")} ${p.text}`);
    const tf = new Map<string, number>();
    for (const t of tokens) tf.set(t, (tf.get(t) || 0) + 1);
    return { p, tf, len: tokens.length || 1 };
  });
  const avgLen = docs.reduce((s, d) => s + d.len, 0) / docs.length;
  const N = docs.length;
  const idf = new Map(queryTerms.map(term => {
    const df = docs.filter(d => d.tf.has(term)).length;
    return [term, Math.log(1 + (N - df + 0.5) / (df + 0.5))];
  }));

  const scored = docs.map(d => {
    let score = 0;
    for (const term of queryTerms) {
      const f = d.tf.get(term);
      if (!f) continue;
      score += idf.get(term)! * (f * (k1 + 1)) / (f + k1 * (1 - b + b * (d.len / avgLen)));
    }
    return { ...d.p, score };
  }).filter(r => r.score > 0).sort((a, b2) => b2.score - a.score);

  if (!scored.length) return [];
  const threshold = scored[0].score * minRelativeScore;
  const perDoc = new Map<string, number>();
  const out: (T & { score: number })[] = [];
  for (const r of scored) {
    if (r.score < threshold) break;
    const used = perDoc.get(r.documentId) || 0;
    if (used >= perDocument) continue;
    perDoc.set(r.documentId, used + 1);
    out.push(r);
    if (out.length >= limit) break;
  }
  return out;
}
