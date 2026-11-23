/**
 * Splits extracted document text into overlapping passages ("chunks").
 * Chunks are the unit of retrieval today (lexical BM25) and will be the unit of embedding in Phase 2.
 * Pure function — no I/O — so it is unit-tested directly.
 */
export function chunkText(text: string, maxChars = 900, overlapChars = 150): string[] {
  const clean = text.replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];

  // Prefer paragraph boundaries, then sentence boundaries, then hard cuts.
  const pieces: string[] = [];
  for (const para of clean.split(/\n\n/)) {
    if (para.length <= maxChars) { pieces.push(para); continue; }
    const sentences = para.match(/[^.!?\n]+[.!?]*\s*|\n/g) || [para];
    for (const s of sentences) {
      if (s.length <= maxChars) pieces.push(s);
      else for (let i = 0; i < s.length; i += maxChars) pieces.push(s.slice(i, i + maxChars));
    }
  }

  const chunks: string[] = [];
  let current = "";
  for (const piece of pieces) {
    const joiner = current && !current.endsWith("\n") ? "\n\n" : "";
    if ((current + joiner + piece).length > maxChars && current) {
      chunks.push(current.trim());
      const tail = current.slice(-overlapChars);
      const cut = tail.search(/\s/);
      current = (cut >= 0 ? tail.slice(cut + 1) : tail) + " " + piece;
    } else {
      current = current + joiner + piece;
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks;
}
