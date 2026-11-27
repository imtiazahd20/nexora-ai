import "server-only";
import { processMining } from "@/lib/server/mining";
import { randomUUID } from "node:crypto";
import db from "@/lib/server/db";

/** Who and what an AI call is for, so usage can be reported per workspace and per feature. */
export type UsageTrack = { workspaceId: string; userId?: string; feature: "chat" | "agent" | "team" | "workflow" | "ingest" };

/** ~4 characters per token: only used when the provider does not report real token counts. */
export const estimateTokens = (text: string) => Math.max(1, Math.ceil(text.length / 4));

export async function recordUsage(t: UsageTrack, model: string, promptTokens: number, completionTokens: number, estimated: boolean) {
  try {
    await db.prepare("INSERT INTO ai_usage (id, workspace_id, user_id, feature, model, prompt_tokens, completion_tokens, estimated, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(randomUUID(), t.workspaceId, t.userId ?? null, t.feature, model, Math.round(promptTokens), Math.round(completionTokens), estimated ? 1 : 0, new Date().toISOString());
  } catch (e) { console.error("[usage] could not record", e); } // reporting must never break an answer
}

/** Illustrative paid-tier prices (USD per 1M tokens). The free Gemini tier costs nothing; this shows what the same use would cost on a paid plan. */
export function prices() {
  const n = (v: string | undefined, d: number) => { const x = Number(v); return Number.isFinite(x) && x >= 0 && v ? x : d; };
  return { input: n(process.env.AI_PRICE_INPUT_PER_M, 0.1), output: n(process.env.AI_PRICE_OUTPUT_PER_M, 0.4) };
}

type Row = { day: string; feature: string; model: string; userId: string | null; p: number; c: number; n: number };

export async function analytics(workspaceId: string, days: number) {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const rows = (await db.prepare(
    "SELECT created_at as day, feature, model, user_id as userId, prompt_tokens as p, completion_tokens as c, estimated as n FROM ai_usage WHERE workspace_id = ? AND created_at >= ? ORDER BY created_at"
  ).all(workspaceId, since)) as Row[];
  const pr = prices();
  const cost = (p: number, c: number) => (p * pr.input + c * pr.output) / 1_000_000;
  const sum = (list: Row[]) => list.reduce((a, r) => ({ calls: a.calls + 1, promptTokens: a.promptTokens + Number(r.p), completionTokens: a.completionTokens + Number(r.c) }), { calls: 0, promptTokens: 0, completionTokens: 0 });
  const group = (key: (r: Row) => string) => {
    const m = new Map<string, Row[]>();
    for (const r of rows) m.set(key(r), [...(m.get(key(r)) || []), r]);
    return [...m.entries()].map(([k, v]) => { const t = sum(v); return { key: k, ...t, estCost: cost(t.promptTokens, t.completionTokens) }; }).sort((a, b) => (b.promptTokens + b.completionTokens) - (a.promptTokens + a.completionTokens));
  };
  const total = sum(rows);
  const names = new Map(((await db.prepare("SELECT u.id, u.name FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = ?").all(workspaceId)) as { id: string; name: string }[]).map(u => [u.id, u.name]));

  const agentRows = (await db.prepare(
    `SELECT a.name, COUNT(r.id) as runs, SUM(CASE WHEN r.status = 'completed' THEN 1 ELSE 0 END) as ok
       FROM agents a LEFT JOIN agent_runs r ON r.agent_id = a.id AND r.created_at >= ? WHERE a.workspace_id = ? GROUP BY a.id, a.name ORDER BY runs DESC`
  ).all(since, workspaceId)) as { name: string; runs: number; ok: number | null }[];
  const wfRows = (await db.prepare("SELECT status, COUNT(*) as c FROM workflow_runs WHERE workspace_id = ? AND created_at >= ? GROUP BY status").all(workspaceId, since)) as { status: string; c: number }[];
  const wf: Record<string, number> = {};
  for (const r of wfRows) wf[r.status] = Number(r.c);
  const wfTotal = Object.values(wf).reduce((a, b) => a + b, 0);

  return {
    days, prices: pr,
    totals: { ...total, tokens: total.promptTokens + total.completionTokens, estCost: cost(total.promptTokens, total.completionTokens), estimatedShare: rows.length ? rows.filter(r => Number(r.n) === 1).length / rows.length : 0 },
    daily: rows.map(r => ({ at: r.day, tokens: Number(r.p) + Number(r.c) })),
    byFeature: group(r => r.feature), byModel: group(r => r.model),
    byUser: group(r => (r.userId && names.get(r.userId)) || "Unknown").slice(0, 8),
    agents: agentRows.map(a => ({ name: a.name, runs: Number(a.runs), successRate: Number(a.runs) ? Math.round((Number(a.ok || 0) / Number(a.runs)) * 100) : null })),
    process: await processMining(workspaceId, since),
    workflows: { total: wfTotal, completed: wf.completed || 0, failed: (wf.failed || 0) + (wf.rejected || 0), waiting: wf.waiting_approval || 0, completionRate: wfTotal ? Math.round(((wf.completed || 0) / wfTotal) * 100) : null }
  };
}
