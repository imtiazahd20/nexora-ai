import "server-only";
import { HttpError } from "@/lib/server/http";
import { audit } from "@/lib/server/workspace";
import type { ChatMessage, ChatModel } from "@/lib/server/ai";

/** One blocked term per line (or comma separated). Case-insensitive; very short entries are ignored. */
export function parseTerms(text: string): string[] {
  return [...new Set(text.split(/[\n,]/).map(t => t.trim()).filter(t => t.length >= 2).slice(0, 100))];
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Replaces blocked terms with "[removed]". */
export function redact(text: string, terms: string[]) {
  if (!terms.length) return text;
  const re = new RegExp(terms.sort((a, b) => b.length - a.length).map(escape).join("|"), "gi");
  return text.replace(re, "[removed]");
}

/** Streaming version: holds back the last few characters so a term split across chunks is still caught. */
export function createRedactor(terms: string[]) {
  const hold = terms.reduce((m, t) => Math.max(m, t.length), 0);
  let buffer = "";
  return {
    push(chunk: string) {
      if (!terms.length) return chunk;
      buffer += chunk;
      const clean = redact(buffer, terms);
      // keep a tail the length of the longest term; anything earlier can no longer start a match
      const keep = Math.min(hold - 1, clean.length);
      const out = clean.slice(0, clean.length - keep);
      buffer = keep > 0 ? clean.slice(clean.length - keep) : "";
      return out;
    },
    flush() { const out = redact(buffer, terms); buffer = ""; return out; }
  };
}

/** Wraps a model so blocked terms never reach the person, whichever feature asked. */
export function guardModel(model: ChatModel, terms: string[]): ChatModel {
  if (!terms.length) return model;
  return {
    async complete(messages: ChatMessage[]) { return redact(await model.complete(messages), terms); },
    async *stream(messages: ChatMessage[]) {
      const r = createRedactor(terms);
      for await (const c of model.stream(messages)) { const o = r.push(c); if (o) yield o; }
      const tail = r.flush(); if (tail) yield tail;
    }
  };
}

const luhn = (digits: string) => {
  let sum = 0, alt = false;
  for (let i = digits.length - 1; i >= 0; i--) { let n = Number(digits[i]); if (alt) { n *= 2; if (n > 9) n -= 9; } sum += n; alt = !alt; }
  return sum % 10 === 0;
};

export type DlpFinding = { type: string; count: number };

/** Looks for things that should not be pasted into an AI tool. Returns only kinds and counts, never the values. */
export function dlpScan(text: string): DlpFinding[] {
  const found = new Map<string, number>();
  const add = (t: string, n = 1) => found.set(t, (found.get(t) || 0) + n);
  for (const m of text.matchAll(/\b(?:\d[ -]?){13,19}\b/g)) { const d = m[0].replace(/[ -]/g, ""); if (d.length >= 13 && d.length <= 19 && luhn(d)) add("Payment card number"); }
  if (/-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/.test(text)) add("Private key");
  for (const _ of text.matchAll(/\bAKIA[0-9A-Z]{16}\b/g)) add("AWS access key");
  for (const _ of text.matchAll(/\bAIza[0-9A-Za-z_-]{35}\b/g)) add("Google API key");
  for (const _ of text.matchAll(/\bsk-[A-Za-z0-9_-]{20,}\b/g)) add("API secret key");
  for (const _ of text.matchAll(/\bgh[pousr]_[A-Za-z0-9]{30,}\b/g)) add("GitHub token");
  for (const _ of text.matchAll(/\b(?:password|passwd|pwd)\s*[:=]\s*\S{6,}/gi)) add("Password");
  for (const _ of text.matchAll(/\b\d{3}-\d{2}-\d{4}\b/g)) add("US social security number");
  return [...found].map(([type, count]) => ({ type, count }));
}

export type DlpMode = "off" | "warn" | "block";

/** In "block" mode throws a clear error; otherwise returns the findings so the caller can log a warning. */
export function enforceDlp(mode: DlpMode, texts: string[], where: string): DlpFinding[] {
  if (mode === "off") return [];
  const all = new Map<string, number>();
  for (const t of texts) for (const f of dlpScan(t)) all.set(f.type, (all.get(f.type) || 0) + f.count);
  const findings = [...all].map(([type, count]) => ({ type, count }));
  if (findings.length && mode === "block") {
    throw new HttpError(`Blocked by your data-protection rule: ${where} appears to contain ${findings.map(f => f.type.toLowerCase()).join(", ")}. Remove it and try again.`, 422);
  }
  return findings;
}

/** Runs the workspace's data-protection rule over some text and records a warning in the audit log when it only warns. */
export async function dlpGate(ctx: { workspaceId: string; userId: string; userName: string }, mode: DlpMode, texts: string[], where: string) {
  const findings = enforceDlp(mode, texts, where);
  if (findings.length) await audit(ctx, "dlp.flagged", where, findings.map(f => `${f.type} x${f.count}`).join(", "));
  return findings;
}
