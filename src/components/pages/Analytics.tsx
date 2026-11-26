"use client";

import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/client/api";
import { Empty, InlineError } from "@/components/ui";
import { BarChart3 } from "lucide-react";

type Group = { key: string; calls: number; promptTokens: number; completionTokens: number; estCost: number };
type Data = {
  days: number; prices: { input: number; output: number };
  totals: { calls: number; tokens: number; promptTokens: number; completionTokens: number; estCost: number; estimatedShare: number };
  daily: { at: string; tokens: number }[]; byFeature: Group[]; byModel: Group[]; byUser: Group[];
  agents: { name: string; runs: number; successRate: number | null }[];
  process: { name: string; runs: number; completed: number; failed: number; waiting: number; completionRate: number; avgSeconds: number | null; slowestStep: { name: string; avgSeconds: number } | null; stopsAt: { name: string; count: number } | null }[];
  workflows: { total: number; completed: number; failed: number; waiting: number; completionRate: number | null };
};
const FEATURE: Record<string, string> = { chat: "AI assistant", agent: "Agents", team: "Agent teams", workflow: "Workflows" };
const n = (v: number) => v.toLocaleString();
const money = (v: number) => (v < 0.01 && v > 0 ? "< $0.01" : `$${v.toFixed(2)}`);
const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

/** Admin view: how much AI is used, what the same use would cost on a paid plan, and how agents and workflows perform. */
export default function Analytics() {
  const [days, setDays] = useState<7 | 30>(30);
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { setData(null); api<Data>(`/api/analytics?days=${days}`).then(setData).catch(e => setError(e instanceof Error ? e.message : "Could not load analytics.")); }, [days]);

  const bars = useMemo(() => {
    if (!data) return [];
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const list = Array.from({ length: days }, (_, i) => { const d = new Date(today); d.setDate(d.getDate() - (days - 1 - i)); return { d, v: 0 }; });
    const idx = new Map(list.map((x, i) => [dayKey(x.d), i]));
    for (const r of data.daily) { const i = idx.get(dayKey(new Date(r.at))); if (i !== undefined) list[i].v += r.tokens; }
    const max = Math.max(1, ...list.map(x => x.v));
    return list.map(x => ({ ...x, h: Math.max(x.v ? 8 : 2, (x.v / max) * 100) }));
  }, [data, days]);

  if (error) return <InlineError message={error} onDismiss={() => setError("")} />;
  if (!data) return <p className="muted-note">Loading analytics…</p>;
  const t = data.totals;
  return (
    <div className="page-stack">
      <div className="panel">
        <div className="panel-head"><div><h3>AI usage and cost</h3><p>Last {days} days. {t.estimatedShare > 0.5 ? "Token counts are estimated because the AI provider did not report them." : "Token counts come from the AI provider."}</p></div>
          <div className="seg" role="group" aria-label="Range">{([7, 30] as const).map(r => <button key={r} className={days === r ? "on" : ""} onClick={() => setDays(r)}>{r} days</button>)}</div></div>
        <div className="usage-tiles">
          <div className="usage-tile"><strong>{n(t.calls)}</strong><span>AI calls</span></div>
          <div className="usage-tile"><strong>{n(t.tokens)}</strong><span>Tokens used</span></div>
          <div className="usage-tile"><strong>{money(0)}</strong><span>Billed now (free tier)</span></div>
          <div className="usage-tile"><strong>{money(t.estCost)}</strong><span>Would cost on a paid plan</span></div>
        </div>
        {t.calls ? (
          <div className="usage-bars" role="img" aria-label={`Tokens per day for the last ${days} days`}>
            {bars.map((b, i) => <div className="usage-col" key={i} title={`${b.d.toLocaleDateString(undefined, { month: "short", day: "numeric" })}: ${n(b.v)} tokens`}><div className="usage-bar" style={{ height: `${b.h}%` }} />{(days === 7 || i % 5 === 0) && <small>{b.d.toLocaleDateString(undefined, days === 7 ? { weekday: "short" } : { month: "short", day: "numeric" })}</small>}</div>)}
          </div>
        ) : <Empty icon={<BarChart3 size={21} />} text="No AI calls recorded yet. Ask a question in the assistant and usage will appear here." />}
        <p className="muted-note">Paid-plan estimate uses ${data.prices.input} per million input tokens and ${data.prices.output} per million output tokens (illustrative; change with AI_PRICE_INPUT_PER_M and AI_PRICE_OUTPUT_PER_M). You are on the free tier, so nothing is billed.</p>
      </div>
      <div className="bottom-grid three">
        <div className="panel"><div className="panel-head"><div><h3>By feature</h3></div></div>
          {data.byFeature.length ? data.byFeature.map(g => <div className="mini-row" key={g.key}><div className="mini-main"><strong>{FEATURE[g.key] || g.key}</strong><small>{n(g.calls)} calls · {n(g.promptTokens + g.completionTokens)} tokens</small></div></div>) : <p className="muted-note">No data yet.</p>}</div>
        <div className="panel"><div className="panel-head"><div><h3>By model and person</h3></div></div>
          {[...data.byModel.map(g => ({ ...g, label: g.key })), ...data.byUser.map(g => ({ ...g, label: g.key }))].map((g, i) => <div className="mini-row" key={i}><div className="mini-main"><strong>{g.label}</strong><small>{n(g.calls)} calls · {n(g.promptTokens + g.completionTokens)} tokens</small></div></div>)}
          {!data.byModel.length && <p className="muted-note">No data yet.</p>}</div>
        <div className="panel"><div className="panel-head"><div><h3>Workflow completion</h3></div></div>
          <div className="usage-tile wide"><strong>{data.workflows.completionRate === null ? "n/a" : `${data.workflows.completionRate}%`}</strong><span>{data.workflows.completed} of {data.workflows.total} runs completed</span></div>
          <p className="muted-note">{data.workflows.failed} failed or rejected · {data.workflows.waiting} waiting for approval</p></div>
      </div>
      <div className="panel"><div className="panel-head"><div><h3>Process mining</h3><p>How each automation really runs: how often it finishes, how long it takes, its slowest step and where it most often stops.</p></div></div>
        {data.process.length ? <div className="table-wrap"><table><thead><tr><th>Automation</th><th>Runs</th><th>Finished</th><th>Average time</th><th>Slowest step</th><th>Most often stops at</th></tr></thead>
          <tbody>{data.process.map(p => <tr key={p.name}><td><strong>{p.name}</strong></td><td>{p.runs}</td><td>{p.completionRate}%{p.waiting ? <small> · {p.waiting} waiting</small> : null}</td><td>{p.avgSeconds === null ? "n/a" : `${p.avgSeconds}s`}</td><td>{p.slowestStep ? `${p.slowestStep.name} (${p.slowestStep.avgSeconds}s)` : "n/a"}</td><td>{p.stopsAt ? `${p.stopsAt.name} (${p.stopsAt.count}×)` : "n/a"}</td></tr>)}</tbody></table></div> : <p className="muted-note">Run an automation in the Workflow lab and its process statistics will appear here.</p>}</div>
      <div className="panel"><div className="panel-head"><div><h3>Agent performance</h3><p>Runs and success rate in the last {days} days</p></div></div>
        {data.agents.length ? <div className="table-wrap"><table><thead><tr><th>Agent</th><th>Runs</th><th>Success rate</th></tr></thead>
          <tbody>{data.agents.map(a => <tr key={a.name}><td><strong>{a.name}</strong></td><td>{a.runs}</td><td>{a.successRate === null ? "No runs" : `${a.successRate}%`}</td></tr>)}</tbody></table></div> : <p className="muted-note">No agents yet.</p>}</div>
    </div>
  );
}
