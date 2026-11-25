"use client";

import { useMemo, useState } from "react";
import { ArrowUpRight, Check, FileText, Library, MessageSquare, Plus, Upload, Users, Workflow, X } from "lucide-react";
import { prettyDate } from "@/lib/client/api";
import { CurlyArrow, Empty, Feature, Smiley, Sticker } from "@/components/ui";
import type { AppContext } from "@/components/App";
import type { Usage } from "@/lib/types";

const KINDS: { key: keyof Omit<Usage, "days">; label: string }[] = [
  { key: "chats", label: "Questions asked" }, { key: "agentRuns", label: "Agent runs" }, { key: "teamRuns", label: "Team runs" },
  { key: "workflowRuns", label: "Workflow runs" }, { key: "uploads", label: "Documents added" }
];
const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

/** Basic usage dashboard: activity counts for the last 7 or 30 days, bucketed by the viewer's local day. */
function UsagePanel({ usage }: { usage?: Usage }) {
  const [range, setRange] = useState<7 | 30>(7);
  const data = useMemo(() => {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const days = Array.from({ length: range }, (_, i) => { const d = new Date(today); d.setDate(d.getDate() - (range - 1 - i)); return d; });
    const index = new Map(days.map((d, i) => [dayKey(d), i]));
    const perDay = days.map(() => 0);
    const totals: Record<string, number> = {};
    for (const k of KINDS) {
      totals[k.key] = 0;
      for (const t of usage?.[k.key] || []) {
        const i = index.get(dayKey(new Date(t)));
        if (i !== undefined) { perDay[i]++; totals[k.key]++; }
      }
    }
    return { days, perDay, totals, max: Math.max(1, ...perDay), sum: perDay.reduce((a, b) => a + b, 0) };
  }, [usage, range]);
  return (
    <div className="panel usage-panel">
      <div className="panel-head">
        <div><h3>Usage</h3><p>{data.sum} action{data.sum === 1 ? "" : "s"} in the last {range} days</p></div>
        <div className="seg" role="group" aria-label="Usage range">
          {([7, 30] as const).map(r => <button key={r} className={range === r ? "on" : ""} onClick={() => setRange(r)}>{r} days</button>)}
        </div>
      </div>
      <div className="usage-body">
        <div className="usage-tiles">
          {KINDS.map(k => <div className="usage-tile" key={k.key}><strong>{data.totals[k.key]}</strong><span>{k.label}</span></div>)}
        </div>
        <div className="usage-bars" role="img" aria-label={`Daily activity for the last ${range} days`}>
          {data.days.map((d, i) => (
            <div className="usage-col" key={i} title={`${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })}: ${data.perDay[i]}`}>
              <div className="usage-bar" style={{ height: `${Math.max(data.perDay[i] ? 8 : 2, (data.perDay[i] / data.max) * 100)}%` }} />
              {(range === 7 || i % 5 === 0) && <small>{d.toLocaleDateString(undefined, range === 7 ? { weekday: "short" } : { month: "short", day: "numeric" })}</small>}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function Overview({ ctx }: { ctx: AppContext }) {
  const { stats, go } = ctx;
  const ai = stats.ai;
  return (
    <div className="page-stack">
      <section className="hero-card" aria-labelledby="hero-title">
        <div className="hero-copy">
          <p className="hero-hello">Hey there,</p>
          <h2 id="hero-title">
            Your company,<br />thinking{" "}
            <span className="circled">
              together
              <svg viewBox="0 0 300 110" preserveAspectRatio="none" aria-hidden="true">
                <path pathLength="1" d="M40 18C120 -2 270 4 292 46c18 36-70 60-160 58C40 102 2 84 8 56 14 26 90 10 200 12" />
              </svg>
            </span>
          </h2>
          <p>Upload what your team knows, ask questions in plain words, and build AI helpers that do the busywork — all in one place.</p>
          <div className="hero-actions">
            <button className="hero-btn" onClick={() => go("assistant")}><MessageSquare size={17} /> Ask NEXORA</button>
            <button className="secondary-btn" onClick={() => go("knowledge")}><Upload size={17} /> Add knowledge</button>
          </div>
        </div>
        <div className="hero-badges">
          <a className="badge-tile" href="#knowledge"><strong>{stats.documents}</strong><span>Documents</span><small>{stats.chunks} searchable passage{stats.chunks === 1 ? "" : "s"}</small></a>
          <a className="badge-tile" href="#agents"><strong>{stats.agents}</strong><span>AI agents</span><small>{stats.agentRuns + stats.teamRuns} run{stats.agentRuns + stats.teamRuns === 1 ? "" : "s"} so far</small></a>
          <a className="badge-tile" href="#approvals"><strong>{stats.pendingApprovals}</strong><span>To approve</span><small>{stats.connections} tool{stats.connections === 1 ? "" : "s"} connected</small></a>
          <button className={`badge-tile ${ai.configured ? "" : "warn-tile"}`} onClick={ctx.openSetupHelp} style={{ textAlign: "left", font: "inherit" }}>
            <strong>{ai.configured ? "On" : "Off"}</strong><span>AI model</span><small>{ai.configured ? ai.model : "Add your API key"}</small>
          </button>
        </div>
        <div className="hero-note" aria-hidden="true">wow! <CurlyArrow /></div>
      </section>

      <div className="section-heading">
        <div><h3>What you can do here</h3><p>Pick a starting point. Everything works with your own documents.</p></div>
        <Smiley />
      </div>
      <div className="feature-grid">
        <Feature color="blue" icon={<MessageSquare />} title="AI assistant" text="Ask questions and get answers that cite your company documents." action="Open assistant" onClick={() => go("assistant")} />
        <Feature color="peach" icon={<Library />} title="Knowledge hub" text="Upload PDFs, Word files and notes so NEXORA can search them." action="Manage knowledge" onClick={() => go("knowledge")} />
        <Feature color="yellow" icon={<Users />} title="Agent teams" text="Give one goal; a team of agents splits it, collaborates and answers." action="Run a team" onClick={() => go("teams")} />
        <Feature color="lime" icon={<Workflow />} title="Workflow lab" text="Automations that search, write, ask for approval and act in your tools." action="Run a workflow" onClick={() => go("workflows")} />
      </div>

      <UsagePanel usage={stats.usage} />

      <div className="bottom-grid three">
        <div className="panel">
          <div className="panel-head"><div><h3>Recent knowledge</h3><p>Latest uploads</p></div><button className="text-btn" onClick={() => go("knowledge")}>View all <ArrowUpRight size={14} /></button></div>
          {stats.latestDocs.length
            ? stats.latestDocs.map(d => <div className="mini-row" key={d.id}><div className="file-icon"><FileText size={16} /></div><div className="mini-main"><strong>{d.name}</strong><small>{prettyDate(d.createdAt)}</small></div><Check size={17} className="success-icon" /></div>)
            : <Empty text="No documents yet. Upload your first one to get started." />}
        </div>
        <div className="panel">
          <div className="panel-head"><div><h3>Recent workflow runs</h3><p>Latest results</p></div><button className="text-btn" onClick={() => go("workflows")}>View all <ArrowUpRight size={14} /></button></div>
          {stats.latestRuns.length
            ? stats.latestRuns.map(r => <div className="mini-row" key={r.id}><div className="file-icon"><Workflow size={16} /></div><div className="mini-main"><strong>{r.name}</strong><small>{prettyDate(r.createdAt)}</small></div>{r.status === "completed" ? <Check size={17} className="success-icon" /> : <X size={17} className="fail-icon" />}</div>)
            : <Empty icon={<Workflow size={21} />} text="No runs yet. Try a research brief in the Workflow lab." />}
        </div>
        <div className="panel">
          <div className="panel-head"><div><h3>Quick actions</h3><p>One click to get going</p></div><Sticker tone="peach" tilt="r">Fresh</Sticker></div>
          <button className="quick-action" onClick={() => go("integrations")}><Plus size={18} /><span><strong>Connect a tool</strong><small>Slack, Jira, Google, Microsoft…</small></span><ArrowUpRight size={16} /></button>
          {ctx.can("write") && <button className="quick-action" onClick={() => ctx.openAgentEditor()}><Plus size={18} /><span><strong>Create an AI agent</strong><small>Build a specialist assistant</small></span><ArrowUpRight size={16} /></button>}
          <button className="quick-action" onClick={() => go("workflows")}><Workflow size={18} /><span><strong>Run a workflow</strong><small>Use a ready-made template</small></span><ArrowUpRight size={16} /></button>
        </div>
      </div>
    </div>
  );
}
