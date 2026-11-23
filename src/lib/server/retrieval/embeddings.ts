import { stem, tokenize } from "@/lib/server/retrieval/lexical";

/**
 * Embeddings turn text into lists of numbers so passages with similar MEANING end up close together,
 * even when they share no words ("hotel budget" ↔ "lodging limit per night").
 *
 * Two embedders implement the same interface:
 *  - LocalEmbedder: built in, works offline, no key. Uses feature hashing plus a small concept
 *    lexicon (synonym groups). Good for demos and common business vocabulary, but it is NOT a trained
 *    language model.
 *  - OpenAIEmbedder (see ../embedder.ts): real semantic embeddings when an API key is configured.
 */
export interface Embedder {
  id: string;
  embed(texts: string[]): Promise<Float32Array[]>;
}

export const LOCAL_DIM = 768;

const CONCEPT_GROUPS: string[] = [
  "pay salary wage compensation bonus income payroll stipend remuneration earnings",
  "vacation holiday leave pto absence sabbatical",
  "travel trip flight airfare hotel lodging accommodation airline journey itinerary trains",
  "expense reimburse reimbursement receipt claim refund spend spending cost budget",
  "security secure password breach vulnerability phishing malware encryption credential incident threat",
  "risk danger hazard exposure concern issue worry",
  "laptop computer device equipment hardware notebook workstation",
  "hire recruit onboard onboarding candidate employee staff hiring",
  "terminate dismiss fire offboard resign resignation",
  "customer client account buyer prospect",
  "deal opportunity pipeline sale revenue quote contract",
  "bug defect ticket problem error failure outage",
  "meeting call sync standup workshop",
  "plan roadmap strategy schedule timeline milestone",
  "approve approval authorize authorization signoff consent permission",
  "policy rule guideline standard procedure regulation compliance",
  "delay late slip postpone overdue behind",
  "launch release rollout ship deploy golive",
  "vendor supplier provider contractor",
  "purchase buy procure procurement order requisition",
  "invoice bill payment billing",
  "inventory stock warehouse supply shipment logistics",
  "pilot trial prototype poc experiment",
  "help support assistance helpdesk",
  "privacy gdpr personal confidential pii",
  "price pricing fee rate",
  "limit cap maximum threshold ceiling quota allowance",
  "night nightly overnight",
  "manager boss supervisor lead director",
  "remote wfh homeworking telework hybrid"
];

const CONCEPT_OF = new Map<string, string[]>();
CONCEPT_GROUPS.forEach((group, i) => {
  for (const word of group.split(" ")) {
    const key = stem(word.toLowerCase());
    CONCEPT_OF.set(key, [...(CONCEPT_OF.get(key) || []), `concept:${i}`]);
  }
});

function fnv(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

function add(vec: Float32Array, feature: string, weight: number) {
  const h = fnv(feature);
  vec[h % vec.length] += (h & 0x80000000 ? -1 : 1) * weight;
}

export function localEmbed(text: string): Float32Array {
  const vec = new Float32Array(LOCAL_DIM);
  const tokens = tokenize(text);
  tokens.forEach((t, i) => {
    add(vec, `w:${t}`, 1);
    for (const c of CONCEPT_OF.get(t) || []) add(vec, c, 1.3);
    if (i > 0) add(vec, `b:${tokens[i - 1]}_${t}`, 0.5);
    if (t.length > 4 && !/\d/.test(t)) for (let k = 0; k <= t.length - 3; k++) add(vec, `c:${t.slice(k, k + 3)}`, 0.12);
  });
  let norm = 0;
  for (const v of vec) norm += v * v;
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < vec.length; i++) vec[i] /= norm;
  return vec;
}

export class LocalEmbedder implements Embedder {
  id = "local-concepts-v1";
  async embed(texts: string[]) { return texts.map(localEmbed); }
}

export function cosine(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) dot += a[i] * b[i];
  const na = Math.sqrt(a.reduce((s, v) => s + v * v, 0)) || 1;
  const nb = Math.sqrt(b.reduce((s, v) => s + v * v, 0)) || 1;
  return dot / (na * nb);
}

export function toBuffer(v: Float32Array): Buffer {
  return Buffer.from(v.buffer, v.byteOffset, v.byteLength);
}
export function fromBuffer(buf: Buffer): Float32Array {
  const copy = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
  return new Float32Array(copy);
}
