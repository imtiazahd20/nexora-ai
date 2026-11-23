"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Bot, Check, ChevronDown, ChevronRight, CircleX, Clock, Loader2, Network, Sparkles, Users, Zap } from "lucide-react";
import { api, prettyDateTime, streamEvents, ApiError } from "@/lib/client/api";
import type { TeamRun, TeamStep } from "@/lib/types";
import { CopyButton, InlineError, Markdown, PageIntro, SourceList } from "@/components/ui";
import type { AppContext } from "@/components/App";

type Event =
  | { type: "plan"; steps: { agent: string; task: string }[] }
  | { type: "step_start"; index: number; agent: string; task: string }
  | { type: "step_done"; index: number; step: TeamStep }
  | { type: "final"; run: TeamRun }
  | { type: "error"; message: string; run?: TeamRun };

type Live = { plan: { agent: string; task: string }[]; done: Record<number, TeamStep>; active: number; final?: TeamRun };

const EXAMPLES = [
  "Review where the Nexora pilot stands, rank the biggest risks and recommend what leadership should decide this week.",
  "Prepare a briefing for the CEO on the onboarding budget issue and propose a Jira issue to track it.",
  "What do we know about pilot security readiness, and what must happen before kickoff?"
];

export default function Teams({ ctx }: { ctx: AppContext }) {
  const [goal, setGoal] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [live, setLive] = useState<Live | null>(null);
  const [history, setHistory] = useState<TeamRun[]>([]);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const canRun = ctx.can("run");

  const load = useCallback(async () => { try { setHistory(await api<TeamRun[]>("/api/teams")); } catch { /* ignore */ } }, []);
  useEffect(() => { load(); }, [load]);

  const agents = ctx.agents;
  const chosen = useMemo(() => (picked.length ? picked : agents.map(a => a.id)), [picked, agents]);

  async function run() {
    if (goal.trim().length < 5 || busy) return;
    setBusy(true); setError(""); setLive({ plan: [], done: {}, active: -1 });
    try {
      await streamEvents<Event>("/api/teams", { goal, agentIds: chosen }, e => {
        setLive(prev => {
          const cur = prev || { plan: [], done: {}, active: -1 };
          if (e.type === "plan") return { ...cur, plan: e.steps, active: 0 };
          if (e.type === "step_start") return { ...cur, active: e.index };
          if (e.type === "step_done") return { ...cur, done: { ...cur.done, [e.index]: e.step }, active: e.index + 1 };
          if (e.type === "final") return { ...cur, final: e.run, active: -1 };
          return cur;
        });
        if (e.type === "error") { setError(e.message); if (e.run) setLive(prev => prev ? { ...prev, final: undefined } : prev); }
      });
      ctx.notify("Team finished."); ctx.refresh(); load();
    } catch (e) { setError(e instanceof ApiError || e instanceof Error ? e.message : "The team could not run."); }
    finally { setBusy(false); }
  }

  const toggle = (id: string) => setPicked(p => { const base = p.length ? p : agents.map(a => a.id); return base.includes(id) ? base.filter(x => x !== id) : [...base, id]; });
  const final = live?.final;

  return (
    <div className="page-stack">
      <PageIntro eyebrow="Many agents, one goal" tone="lime" title="Agent teams" text="Give a goal. A team lead splits it between your specialist agents, they pass work to each other, and you get one combined answer." />
      <div className="panel team-builder">
        <div className="panel-head"><div><h3>New team run</h3><p>Pick which agents may join, then describe the goal in plain words.</p></div><Users size={18} className="muted-icon" /></div>
        <div className="field-label">Team members <span className="char-count">{chosen.length} of {agents.length} selected</span></div>
        {agents.length ? (
          <div className="member-chips" role="group" aria-label="Team members">
            {agents.map(a => (
              <button key={a.id} type="button" aria-pressed={chosen.includes(a.id)} className={`member-chip ${chosen.includes(a.id) ? "on" : ""}`} onClick={() => toggle(a.id)} disabled={!canRun || busy}>
                <Bot size={14} />{a.name}{chosen.includes(a.id) && <Check size={13} />}
              </button>
            ))}
          </div>
        ) : <p className="muted-note">No agents yet. Create some in the Agent studio, then come back.</p>}
        <label className="field-label" htmlFor="team-goal">Goal</label>
        <textarea id="team-goal" className="form-textarea" rows={4} maxLength={4000} value={goal} disabled={!canRun}
          onChange={e => setGoal(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) run(); }}
          placeholder={canRun ? "e.g. Review where the Nexora pilot stands and tell me the top risks and what to decide this week…" : "Viewers can read team results but not start runs."} />
        {canRun && <div className="example-row">{EXAMPLES.map(x => <button key={x} type="button" className="example-chip" onClick={() => setGoal(x)}>{x.length > 70 ? `${x.slice(0, 68)}…` : x}</button>)}</div>}
        <button className="primary-btn run-workflow-btn" disabled={!canRun || goal.trim().length < 5 || busy || !agents.length} onClick={run}>
          {busy ? <Loader2 size={16} className="spin" /> : <Zap size={16} />} {busy ? "Team is working…" : "Run team"}
        </button>
        <InlineError message={error} onDismiss={() => setError("")} />
        {error && /API key|not configured/i.test(error) && <button className="text-btn" onClick={ctx.openSetupHelp}>How to connect AI</button>}
      </div>

      {live && live.plan.length > 0 && (
        <div className="panel">
          <div className="panel-head"><div><h3>{final ? "Team result" : "Team at work"}</h3><p>{final ? `Finished in ${((final.durationMs || 0) / 1000).toFixed(1)}s` : "The team lead made this plan. Each agent hands its work to the next."}</p></div>{busy ? <Loader2 size={18} className="spin" /> : <Network size={18} className="muted-icon" />}</div>
          <ol className="team-flow">
            {live.plan.map((p, i) => {
              const d = live.done[i];
              const state = d ? d.status : live.active === i && busy ? "active" : "pending";
              return (
                <li key={i} className={`team-step ${state}`}>
                  <div className="team-dot">{state === "completed" ? <Check size={13} /> : state === "failed" ? <CircleX size={13} /> : state === "active" ? <Loader2 size={13} className="spin" /> : i + 1}</div>
                  <div className="team-step-body">
                    <div className="team-step-head"><strong>{p.agent}</strong>{d && <small>{(d.durationMs / 1000).toFixed(1)}s</small>}</div>
                    <p>{p.task}</p>
                    {d?.output && <StepOutput step={d} />}
                    {d?.error && <p className="step-error">{d.error}</p>}
                  </div>
                </li>
              );
            })}
          </ol>
          {final?.output && (
            <div className="agent-result">
              <div className="result-label"><Sparkles size={14} /> Combined answer <span className="spacer" /><CopyButton text={final.output} /></div>
              <div className="output-content"><Markdown>{final.output}</Markdown></div>
              <SourceList sources={final.sources} />
              {!!final.proposals && <div className="info-strip"><Clock size={17} /><span><strong>{final.proposals} action{final.proposals === 1 ? "" : "s"} proposed.</strong> They are waiting in <a href="#approvals">Approvals</a>. Nothing runs until an admin approves.</span></div>}
            </div>
          )}
        </div>
      )}

      <div className="panel">
        <div className="panel-head"><div><h3>Past team runs <span className="count-badge">{history.length}</span></h3><p>Open a run to see who did what.</p></div></div>
        {history.length ? history.map(r => (
          <div key={r.id} className="team-history">
            <button className="history-row" onClick={() => setOpen(o => ({ ...o, [r.id]: !o[r.id] }))} aria-expanded={!!open[r.id]}>
              {open[r.id] ? <ChevronDown size={14} /> : <ChevronRight size={14} />}<span>{r.goal}</span>
              <small>{r.status === "completed" ? "" : "failed · "}{r.trace.length} step{r.trace.length === 1 ? "" : "s"} · {prettyDateTime(r.createdAt)}</small>
            </button>
            {open[r.id] && (
              <div className="team-history-body">
                <ol className="team-flow compact">{r.trace.map((t, i) => <li key={i} className={`team-step ${t.status}`}><div className="team-dot">{t.status === "completed" ? <Check size={12} /> : <CircleX size={12} />}</div><div className="team-step-body"><div className="team-step-head"><strong>{t.agent}</strong></div><p>{t.task}</p></div></li>)}</ol>
                {r.output && <div className="output-content"><Markdown>{r.output}</Markdown></div>}
              </div>
            )}
          </div>
        )) : <p className="muted-note">No team runs yet.</p>}
      </div>
      <div className="info-strip"><Network size={17} /><span>Teams run one agent after another and share notes between them. Agents only see documents your role may open. Proposed actions in connected tools always wait for an admin.</span></div>
    </div>
  );
}

function StepOutput({ step }: { step: TeamStep }) {
  const [shown, setShown] = useState(false);
  return (
    <div>
      <button className="text-btn" onClick={() => setShown(v => !v)}>{shown ? "Hide" : "Show"} what {step.agent} wrote</button>
      {shown && <div className="step-output"><Markdown>{step.output}</Markdown><SourceList sources={step.sources} /></div>}
    </div>
  );
}
