"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Activity, AlertTriangle, ArrowDown, ArrowUp, Check, CircleX, Clock, FileText, GitBranch, Hourglass, Loader2, CalendarClock, Plus, RotateCcw, Search, Send,
  Settings2, Share2, SkipForward, Sparkles, Trash2, Workflow, Zap, LayoutList, Network, GripVertical, Play, Flag
} from "lucide-react";
import { reorder } from "@/lib/client/reorder";
import { api, prettyDateTime, sendJson, ApiError, remove } from "@/lib/client/api";
import type { Connector, StepDef, WorkflowRun, WorkflowStep, WorkflowTemplate } from "@/lib/types";
import { CopyButton, InlineError, Markdown, Modal, ModalHead, PageIntro, SourceList, StatusBadge } from "@/components/ui";
import type { AppContext } from "@/components/App";
import { ShareModal } from "@/components/pages/Share";

const ICONS: Record<string, typeof Search> = { search: Search, file: FileText, check: Check, sparkles: Sparkles, alert: AlertTriangle, send: Send, zap: Zap };
const TYPE_LABEL: Record<StepDef["type"], string> = { retrieve: "Search knowledge", ai: "AI writes", condition: "If / then", approval: "Human review", action: "Connector action" };
const ACCESS_LABEL = { viewer: "Everyone", editor: "Editors and admins", admin: "Admins only" } as const;

export default function Workflows({ ctx, active }: { ctx: AppContext; active: boolean }) {
  const [templates, setTemplates] = useState<WorkflowTemplate[]>([]);
  const [runs, setRuns] = useState<WorkflowRun[]>([]);
  const [selected, setSelected] = useState("research");
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [current, setCurrent] = useState<WorkflowRun | null>(null);
  const [builder, setBuilder] = useState<WorkflowTemplate | "new" | null>(null);
  const [sharing, setSharing] = useState<WorkflowTemplate | null>(null);
  const canRun = ctx.can("run");
  type Sched = { id: string; workflowName: string; input: string; createdByName: string; lastRunAt: string | null; lastStatus: string };
  const [schedules, setSchedules] = useState<Sched[]>([]);
  const [cronEnabled, setCronEnabled] = useState(false);
  const loadSchedules = useCallback(async () => {
    try { const d = await api<{ schedules: Sched[]; cronEnabled: boolean }>("/api/workflows/schedules"); setSchedules(d.schedules); setCronEnabled(d.cronEnabled); } catch { /* shown on next load */ }
  }, []);
  async function scheduleDaily() {
    setError("");
    try { await sendJson("/api/workflows/schedules", { workflow: selected, input }); ctx.notify("Scheduled to run every day."); await loadSchedules(); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not schedule."); }
  }
  type Hk = { id: string; workflowName: string; createdByName: string; lastRunAt: string | null; lastStatus: string };
  const [hooks, setHooks] = useState<Hk[]>([]);
  const [newHook, setNewHook] = useState("");
  const isAdmin = ctx.can("manage");
  const loadHooks = useCallback(async () => {
    try { setHooks((await api<{ hooks: Hk[] }>("/api/workflows/hooks")).hooks); } catch { /* shown on next load */ }
  }, []);
  async function makeHook() {
    setError("");
    try { const r = await sendJson<{ path: string }>("/api/workflows/hooks", { workflow: selected }); setNewHook(window.location.origin + r.path); await loadHooks(); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not create the link."); }
  }
  async function dropHook(id: string) {
    try { await remove(`/api/workflows/hooks?id=${encodeURIComponent(id)}`); setNewHook(""); await loadHooks(); } catch (e) { setError(e instanceof Error ? e.message : "Could not remove."); }
  }
  async function unschedule(id: string) {
    try { await remove(`/api/workflows/schedules?id=${encodeURIComponent(id)}`); await loadSchedules(); } catch (e) { setError(e instanceof Error ? e.message : "Could not remove."); }
  }

  const load = useCallback(async () => {
    try {
      const data = await api<{ templates: WorkflowTemplate[]; runs: WorkflowRun[] }>("/api/workflows");
      setTemplates(data.templates); setRuns(data.runs);
      setCurrent(c => c ? (data.runs.find(r => r.id === c.id) || c) : c);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not load workflows."); }
  }, []);
  useEffect(() => { if (active) { load(); loadSchedules(); loadHooks(); } }, [active, load, loadSchedules, loadHooks]);
  // While something waits for an approval, keep checking so the page updates after an admin decides.
  const waiting = runs.some(r => r.status === "waiting_approval");
  useEffect(() => {
    if (!active || !waiting) return;
    const t = window.setInterval(load, 6000);
    return () => window.clearInterval(t);
  }, [active, waiting, load]);

  async function run() {
    if (!input.trim() || busy) return;
    setBusy(true); setError(""); setCurrent(null);
    try {
      const r = await sendJson<WorkflowRun>("/api/workflows", { workflow: selected, input });
      setCurrent(r);
      ctx.notify(r.status === "waiting_approval" ? "Waiting for an admin to approve." : "Workflow completed.");
    } catch (e) {
      if (e instanceof ApiError && e.data && "steps" in e.data) setCurrent(e.data as unknown as WorkflowRun);
      setError(e instanceof Error ? e.message : "Workflow failed.");
    } finally {
      setBusy(false); load(); ctx.refresh();
    }
  }

  async function deleteCustom(t: WorkflowTemplate) {
    if (!confirm(`Delete the automation "${t.name}"? Past runs stay in the history.`)) return;
    try { await remove(`/api/automations?id=${encodeURIComponent(t.id ?? t.key)}`); if (selected === t.key) setSelected("research"); await load(); ctx.notify("Automation deleted."); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not delete."); }
  }

  const template = templates.find(t => t.key === selected);

  return (
    <div className="page-stack">
      <PageIntro eyebrow="Move work forward" tone="lime" title="Workflow lab" text="Run repeatable automations. They can search knowledge, write with AI, ask a human, and act in your connected tools after approval."
        action={ctx.can("write") ? <button className="primary-btn" onClick={() => setBuilder("new")}><Plus size={16} /> Build an automation</button> : undefined} />
      <div className="workflow-layout">
        <div className="panel workflow-builder">
          <div className="panel-head"><div><h3>New workflow run</h3><p>Choose an automation and provide the task context.</p></div>
            <div className="workflow-status"><span className={busy ? "busy" : ""} /> {busy ? "Running" : "Ready"}</div></div>
          <div className="field-label">Automation</div>
          <div className="workflow-options" role="radiogroup" aria-label="Automation">
            {templates.map(t => {
              const Icon = ICONS[t.icon] || Workflow;
              return (
                <button key={t.key} role="radio" aria-checked={selected === t.key} className={`workflow-option ${selected === t.key ? "selected" : ""}`} onClick={() => setSelected(t.key)}>
                  <div className="option-icon"><Icon /></div><div><strong>{t.name}</strong><small>{t.description}</small></div><span className="radio-dot" />
                </button>
              );
            })}
          </div>
          {template && (
            <div className="flow-preview" aria-label="Steps in this automation">
              {template.steps.map((s, i) => <span key={i} className={`flow-chip ${s.type}`}>{i + 1}. {s.name || TYPE_LABEL[s.type]}</span>)}
              {!template.builtin && ctx.can("write") && <>
                <span className="flow-chip version">v{template.version || 1} · {ACCESS_LABEL[template.access || "viewer"]}</span>
                <button className="text-btn" onClick={() => setBuilder(template)}><Settings2 size={13} /> Edit</button>
                <button className="text-btn" onClick={() => setSharing(template)}><Share2 size={13} /> Share</button>
                <button className="text-btn" onClick={() => deleteCustom(template)}><Trash2 size={13} /> Delete</button></>}
            </div>
          )}
          <label className="field-label" htmlFor="workflow-input">Your input</label>
          <textarea id="workflow-input" className="workflow-textarea" rows={5} maxLength={20000} value={input} onChange={e => setInput(e.target.value)} disabled={!canRun}
            onKeyDown={e => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) run(); }}
            placeholder={canRun ? (template?.placeholder || "Describe what you want the workflow to do…") : "Viewers can read results but not run automations."} />
          <button className="primary-btn run-workflow-btn" disabled={!input.trim() || busy || !canRun} onClick={run}>
            {busy ? <Loader2 size={16} className="spin" /> : <Zap size={16} />} {busy ? "Running workflow…" : "Run workflow"}
          </button>
          <button className="text-btn" disabled={!input.trim() || !canRun} onClick={scheduleDaily}><CalendarClock size={14} /> Run this every day</button>
          <InlineError message={error} onDismiss={() => setError("")} />
          {error && /API key|not configured/i.test(error) && <button className="text-btn" onClick={ctx.openSetupHelp}>How to connect AI</button>}
        </div>
        <div className="panel workflow-output">
          <div className="panel-head">
            <div><h3>{current ? current.workflowName : "Output"}</h3><p>{current ? `${prettyDateTime(current.createdAt)} · ${((current.durationMs || 0) / 1000).toFixed(1)}s` : "Your generated result will appear here."}</p></div>
            {current ? <StatusBadge status={current.status} /> : <div className="output-icon"><Sparkles size={17} /></div>}
          </div>
          {busy ? (
            <div className="output-empty"><div><Loader2 size={25} className="spin" /></div><strong>Working on it</strong><p>Searching your knowledge and running each step…</p></div>
          ) : current ? (
            <>
              <StepList steps={current.steps} />
              {current.status === "waiting_approval" && <div className="warning-strip"><Hourglass size={17} /><span><strong>Waiting for approval.</strong> An admin must decide in <a href="#approvals">Approvals</a>. This page updates by itself afterwards.</span></div>}
              {current.status === "rejected" && <div className="warning-strip"><CircleX size={17} /><span><strong>Rejected.</strong> An admin declined the step, so the automation stopped and nothing was sent.</span></div>}
              {current.output && <><div className="output-content"><Markdown>{current.output}</Markdown></div>
                <div className="message-foot"><SourceList sources={current.sources} /><CopyButton text={current.output} /></div></>}
            </>
          ) : (
            <div className="output-empty"><div><Workflow size={25} /></div><strong>Ready when you are</strong><p>Choose an automation, add your input and run it to see the result.</p></div>
          )}
        </div>
      </div>

      {isAdmin && (
        <div className="panel">
          <div className="panel-head"><div><h3>Start from another tool (webhook) <span className="count-badge">{hooks.length}</span></h3><p>Make a private link for the selected workflow. When another tool sends text to it, the workflow runs. Steps that need approval still wait for an admin.</p></div></div>
          <button className="secondary-btn" onClick={makeHook} disabled={!selected || hooks.length >= 5}><Plus size={14} /> Make a link for the selected workflow</button>
          {newHook && (
            <div className="hook-reveal" role="status"><strong>Copy this now. It is shown only once.</strong>
              <code>{newHook}</code><CopyButton text={newHook} />
              <small>Send a POST request with JSON like {`{"input": "your text"}`}. Treat the link like a password.</small></div>)}
          {hooks.length > 0 && (
            <div className="table-wrap"><table>
              <thead><tr><th>Workflow</th><th>Last call</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>{hooks.map(h => (
                <tr key={h.id}><td><strong>{h.workflowName}</strong><small>made by {h.createdByName}</small></td>
                  <td>{h.lastRunAt ? <>{prettyDateTime(h.lastRunAt)}<small>{h.lastStatus}</small></> : "Not used yet"}</td>
                  <td><button className="icon-btn" aria-label={`Remove link for ${h.workflowName}`} onClick={() => dropHook(h.id)}><Trash2 size={15} /></button></td></tr>
              ))}</tbody></table></div>)}
        </div>
      )}

      {schedules.length > 0 && (
        <div className="panel">
          <div className="panel-head"><div><h3>Daily schedules <span className="count-badge">{schedules.length}</span></h3><p>{cronEnabled ? "These run by themselves once a day. Steps that need approval still wait for an admin." : "Saved, but not running yet: an admin must switch on the daily job (add CRON_SECRET in the hosting settings)."}</p></div><CalendarClock size={17} className="muted-icon" /></div>
          <div className="table-wrap"><table>
            <thead><tr><th>Workflow</th><th>Input</th><th>Last run</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{schedules.map(sc => (
              <tr key={sc.id}><td><strong>{sc.workflowName}</strong><small>set up by {sc.createdByName}</small></td><td>{sc.input.slice(0, 90)}{sc.input.length > 90 ? "…" : ""}</td>
                <td>{sc.lastRunAt ? <>{prettyDateTime(sc.lastRunAt)}<small>{sc.lastStatus}</small></> : "Not yet"}</td>
                <td><button className="icon-btn" aria-label={`Remove schedule for ${sc.workflowName}`} onClick={() => unschedule(sc.id)}><Trash2 size={15} /></button></td></tr>
            ))}</tbody></table></div>
        </div>
      )}

      <div className="panel">
        <div className="panel-head"><div><h3>Run history <span className="count-badge">{runs.length}</span></h3><p>Every run is saved with its steps, timings and result — your execution monitor.</p></div><Activity size={17} className="muted-icon" /></div>
        {runs.length ? (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Workflow</th><th>Input</th><th>Status</th><th>When</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {runs.map(r => (
                  <tr key={r.id} className={current?.id === r.id ? "selected-row" : ""}>
                    <td><strong>{r.workflowName}</strong></td>
                    <td className="truncate-cell" title={r.input}>{r.input}</td>
                    <td><StatusBadge status={r.status} /></td>
                    <td>{prettyDateTime(r.createdAt)}</td>
                    <td className="row-actions">
                      <button className="text-btn" onClick={() => { setCurrent(r); window.scrollTo({ top: 0, behavior: "smooth" }); }}><Clock size={13} /> View</button>
                      <button className="text-btn" onClick={() => { if (r.workflowKey && templates.some(t => t.key === r.workflowKey)) setSelected(r.workflowKey); setInput(r.input); }}><RotateCcw size={13} /> Reuse</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="muted-note">No runs yet.</p>}
      </div>
      <div className="info-strip"><Activity size={17} /><span>Connector actions always wait for an admin&apos;s approval. With sandbox connectors, approved actions are recorded in NEXORA only — nothing reaches a real system.</span></div>
      {builder && <Builder initial={builder === "new" ? undefined : builder} onClose={() => setBuilder(null)} onSaved={async (key) => { setBuilder(null); await load(); setSelected(key); ctx.notify("Automation saved."); }} />}
      {sharing && <ShareModal kind="automation" id={sharing.id ?? sharing.key} name={sharing.name} ctx={ctx} onClose={() => setSharing(null)} />}
    </div>
  );
}

function StepList({ steps }: { steps: WorkflowStep[] }) {
  return (
    <ol className="step-list" aria-label="Execution steps">
      {steps.map((s, i) => (
        <li key={i} className={s.status}>
          {s.status === "completed" ? <Check size={13} /> : s.status === "failed" ? <CircleX size={13} /> : s.status === "waiting" ? <Hourglass size={13} /> : s.status === "skipped" ? <SkipForward size={13} /> : s.status === "running" ? <Loader2 size={13} className="spin" /> : <Clock size={13} />}
          <span>{s.name}{s.detail && <em className="step-detail">{s.detail}</em>}
            {s.output && <details className="step-trace"><summary>Trace: what this step produced</summary><pre>{s.output}</pre></details>}</span>
          <small>{s.status === "completed" || s.status === "failed" ? `${s.durationMs} ms` : s.status}</small>
        </li>
      ))}
    </ol>
  );
}

type DraftStep = StepDef & { _k: number };
let counter = 0;

/** The fields for one step. Used by both the list view and the canvas inspector. */
function StepEditor({ s, i, connectors, set }: { s: DraftStep; i: number; connectors: Connector[]; set: (i: number, patch: Partial<StepDef>) => void }) {
  const conn = s.type === "action" ? connectors.find(c => c.id === s.connector) : undefined;
  const spec = conn?.actions?.find(a => a.id === (s.type === "action" ? s.action : ""));
  return (
    <>
      {s.type === "retrieve" && <p className="muted-note">Searches the Knowledge hub using the person&apos;s input. Only documents their role may open are used.</p>}
      {s.type === "ai" && (<>
        <textarea className="form-textarea" rows={3} aria-label="Instruction for the AI" value={s.instruction} onChange={e => set(i, { instruction: e.target.value })} placeholder="Tell the AI what to write, e.g. Summarize in 5 bullets for the team." />
        <div className="builder-row"><label className="field-label slim" htmlFor={`retry-${s._k}`}>If the AI is busy, retry</label>
          <select id={`retry-${s._k}`} className="form-input" value={s.retries || 0} onChange={e => set(i, { retries: Number(e.target.value) } as Partial<StepDef>)}>
            {[0, 1, 2, 3].map(n => <option key={n} value={n}>{n === 0 ? "Do not retry" : `Up to ${n} more time${n === 1 ? "" : "s"}`}</option>)}</select></div></>)}
      {s.type === "condition" && (<>
        <div className="builder-row">
          <select className="form-input" aria-label="What to check" value={s.field} onChange={e => set(i, { field: e.target.value } as Partial<StepDef>)}>
            <option value="input">The person&apos;s input</option><option value="last">The previous step&apos;s text</option></select>
          <select className="form-input" aria-label="Condition" value={s.operator} onChange={e => set(i, { operator: e.target.value } as Partial<StepDef>)}>
            <option value="contains">contains</option><option value="not_contains">does not contain</option><option value="not_empty">is not empty</option><option value="is_empty">is empty</option></select>
        </div>
        {(s.operator === "contains" || s.operator === "not_contains") && <input className="form-input" aria-label="Text to look for" value={s.value || ""} onChange={e => set(i, { value: e.target.value } as Partial<StepDef>)} placeholder="Text to look for, e.g. urgent" />}
        <div className="builder-row"><label className="field-label slim" htmlFor={`other-${s._k}`}>If it is not true</label>
          <select id={`other-${s._k}`} className="form-input" value={s.otherwise === "stop" ? "stop" : `skip${s.skip || 1}`} onChange={e => e.target.value === "stop" ? set(i, { otherwise: "stop" } as Partial<StepDef>) : set(i, { otherwise: "skip", skip: Number(e.target.value.slice(4)) } as Partial<StepDef>)}>
            <option value="stop">Stop the workflow here</option>{[1, 2, 3, 4].map(n => <option key={n} value={`skip${n}`}>Skip the next {n} step{n === 1 ? "" : "s"}</option>)}</select></div>
        <p className="muted-note">Branching: when the condition is true the workflow carries on to the next step.</p></>)}
      {s.type === "approval" && <input className="form-input" aria-label="What the approver should check" value={s.message} onChange={e => set(i, { message: e.target.value })} placeholder="What should the approver check?" />}
      {s.type === "action" && (<>
        {!connectors.length && <p className="muted-note">No connectors available.</p>}
        <div className="builder-row">
          <select className="form-input" aria-label="Tool" value={s.connector} onChange={e => { const c = connectors.find(x => x.id === e.target.value); set(i, { connector: e.target.value, action: c?.actions?.[0]?.id || "", params: {} } as Partial<StepDef>); }}>
            {connectors.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <select className="form-input" aria-label="Action" value={s.action} onChange={e => set(i, { action: e.target.value, params: {} } as Partial<StepDef>)}>
            {conn?.actions?.map(a => <option key={a.id} value={a.id}>{a.label}</option>)}
          </select>
        </div>
        {spec?.fields.map(f => (
          <div key={f.name}>
            <label className="field-label slim">{f.label}</label>
            <input className="form-input" value={s.params[f.name] || ""} onChange={e => set(i, { params: { ...s.params, [f.name]: e.target.value } } as Partial<StepDef>)} placeholder={f.placeholder || "{{last}} or {{input}}"} />
          </div>
        ))}
        <p className="muted-note">This step always waits for an admin to approve, and is only allowed once the tool is connected.</p>
      </>)}
    </>
  );
}

const NODE_HINT = (s: StepDef) =>
  s.type === "ai" ? (s.instruction.trim() || "Add an instruction") :
  s.type === "approval" ? (s.message.trim() || "Add what to check") :
  s.type === "action" ? `${s.connector || "Choose a tool"} · ${s.action || "action"}` :
  s.type === "condition" ? `${s.field === "input" ? "Input" : "Previous text"} ${s.operator.replace("_", " ")}${s.value ? ` “${s.value}”` : ""}` :
  "Looks through the Knowledge hub";

/** Visual canvas: drag steps to reorder, drag a step type from the palette onto the flow, click a step to edit it. */
function FlowCanvas({ steps, selected, onSelect, onAdd, onMove, onRemove, connectors, set }: {
  steps: DraftStep[]; selected: number | null; onSelect: (k: number | null) => void; onAdd: (t: StepDef["type"], at?: number) => void;
  onMove: (from: number, to: number) => void; onRemove: (i: number) => void; connectors: Connector[]; set: (i: number, patch: Partial<StepDef>) => void;
}) {
  const [over, setOver] = useState<number | null>(null);
  const full = steps.length >= 12;
  function drop(e: React.DragEvent, at: number) {
    e.preventDefault(); setOver(null);
    try {
      const d = JSON.parse(e.dataTransfer.getData("text/nexora-step")) as { kind: "move"; from: number } | { kind: "new"; type: StepDef["type"] };
      if (d.kind === "move") onMove(d.from, at); else if (!full) onAdd(d.type, at);
    } catch { /* not ours */ }
  }
  const zone = (at: number) => (
    <li className={`canvas-link ${over === at ? "over" : ""}`} aria-hidden="true"
      onDragOver={e => { e.preventDefault(); setOver(at); }} onDragLeave={() => setOver(o => o === at ? null : o)} onDrop={e => drop(e, at)}>
      <span className="canvas-line" /><span className="canvas-drop">Drop here</span>
    </li>
  );
  const selIndex = steps.findIndex(s => s._k === selected);
  return (
    <div className="canvas-wrap">
      <div className="canvas-palette" aria-label="Step types">
        <strong>Drag onto the flow</strong>
        {(["retrieve", "ai", "condition", "approval", "action"] as const).map(t => (
          <button key={t} type="button" className={`flow-chip ${t} palette-item`} draggable disabled={full}
            onDragStart={e => { e.dataTransfer.setData("text/nexora-step", JSON.stringify({ kind: "new", type: t })); e.dataTransfer.effectAllowed = "copy"; }}
            onClick={() => onAdd(t)} title="Drag onto the flow, or click to add at the end"><Plus size={13} /> {TYPE_LABEL[t]}</button>
        ))}
        {full && <small>The most steps allowed is 12.</small>}
      </div>
      <div className="canvas-stage">
        <ol className="canvas-flow" aria-label="Workflow steps in order">
          <li className="canvas-end"><Play size={13} /> Person&apos;s input</li>
          {zone(0)}
          {steps.map((s, i) => (
            <li key={s._k} className="canvas-item">
              <div className={`canvas-node ${s.type} ${selected === s._k ? "selected" : ""}`} draggable
                onDragStart={e => { e.dataTransfer.setData("text/nexora-step", JSON.stringify({ kind: "move", from: i })); e.dataTransfer.effectAllowed = "move"; }}>
                <GripVertical size={16} className="canvas-grip" aria-hidden="true" />
                <button type="button" className="canvas-node-main" aria-pressed={selected === s._k} onClick={() => onSelect(selected === s._k ? null : s._k)}>
                  <span className={`flow-chip ${s.type}`}>{i + 1}. {TYPE_LABEL[s.type]}</span>
                  <span className="canvas-hint">{NODE_HINT(s)}</span>
                  {s.type === "condition" && <span className="canvas-branch">If not true: {s.otherwise === "stop" ? "stop here" : `skip next ${s.skip || 1}`}</span>}
                  {s.type === "action" && <span className="canvas-branch">Waits for admin approval</span>}
                </button>
                <button type="button" className="icon-btn" aria-label="Move step up" onClick={() => onMove(i, i - 1)} disabled={i === 0}><ArrowUp size={15} /></button>
                <button type="button" className="icon-btn" aria-label="Move step down" onClick={() => onMove(i, i + 2)} disabled={i === steps.length - 1}><ArrowDown size={15} /></button>
                <button type="button" className="icon-btn danger-hover" aria-label="Remove step" onClick={() => onRemove(i)}><Trash2 size={15} /></button>
              </div>
              {zone(i + 1)}
            </li>
          ))}
          <li className="canvas-end"><Flag size={13} /> Result</li>
        </ol>
        {steps.length === 0 && <p className="muted-note">No steps yet. Drag one from the left, or click it to add.</p>}
        {selIndex >= 0 && (
          <div className="canvas-inspector" aria-live="polite">
            <div className="canvas-inspector-head"><span className={`flow-chip ${steps[selIndex].type}`}>Editing step {selIndex + 1}: {TYPE_LABEL[steps[selIndex].type]}</span><span className="spacer" />
              <button type="button" className="text-btn" onClick={() => onSelect(null)}>Close</button></div>
            <StepEditor s={steps[selIndex]} i={selIndex} connectors={connectors} set={set} />
          </div>)}
      </div>
    </div>
  );
}

type Version = { version: number; name: string; savedBy: string | null; createdAt: string };

function Builder({ initial, onClose, onSaved }: { initial?: WorkflowTemplate; onClose: () => void; onSaved: (key: string) => void }) {
  const [name, setName] = useState(initial?.name || "");
  const [description, setDescription] = useState(initial?.description === "Custom automation" ? "" : initial?.description || "");
  const [access, setAccess] = useState<"viewer" | "editor" | "admin">(initial?.access || "viewer");
  const [versions, setVersions] = useState<Version[]>([]);
  const [steps, setSteps] = useState<DraftStep[]>(initial ? initial.steps.map(s => ({ ...s, _k: counter++ }) as DraftStep) : [{ type: "retrieve", _k: counter++ }, { type: "ai", instruction: "", _k: counter++ }]);
  const [connectors, setConnectors] = useState<Connector[]>([]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (initial?.id) api<{ versions: Version[] }>(`/api/automations?id=${encodeURIComponent(initial.id)}`).then(d => setVersions(d.versions)).catch(() => {}); }, [initial?.id]);
  async function restore(v: number) {
    if (!initial?.id || !confirm(`Restore version ${v}? It is saved as a new version, so nothing is lost.`)) return;
    try { await sendJson("/api/automations", { id: initial.id, restoreVersion: v }, "PUT"); onSaved(initial.id); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not restore."); }
  }
  useEffect(() => { api<{ connectors: Connector[] }>("/api/integrations").then(d => setConnectors(d.connectors.filter(c => c.actions?.length))).catch(() => {}); }, []);

  const set = (i: number, patch: Partial<StepDef>) => setSteps(s => s.map((x, j) => j === i ? ({ ...x, ...patch } as DraftStep) : x));
  const move = (i: number, d: number) => setSteps(s => { const n = [...s]; const j = i + d; if (j < 0 || j >= n.length) return s; [n[i], n[j]] = [n[j], n[i]]; return n; });
  const add = (type: StepDef["type"], at?: number) => setSteps(s => {
    if (s.length >= 12) return s;
    const c = connectors[0];
    const step: DraftStep = type === "retrieve" ? { type, _k: counter++ }
      : type === "ai" ? { type, instruction: "", _k: counter++ }
      : type === "condition" ? { type, field: "last", operator: "contains", value: "", otherwise: "stop", skip: 1, _k: counter++ }
      : type === "approval" ? { type, message: "", _k: counter++ }
      : { type: "action", connector: c?.id || "", action: c?.actions?.[0]?.id || "", params: {}, _k: counter++ };
    const n = [...s]; n.splice(at === undefined ? n.length : Math.max(0, Math.min(at, n.length)), 0, step);
    setSelected(step._k);
    return n;
  });
  const moveTo = (from: number, to: number) => setSteps(s => reorder(s, from, to));
  const [view, setView] = useState<"canvas" | "list">("canvas");
  const [selected, setSelected] = useState<number | null>(null);

  const [plain, setPlain] = useState("");
  const [drafting, setDrafting] = useState(false);
  async function draftFromWords() {
    setDrafting(true); setError("");
    try {
      const d = await sendJson<{ name: string; steps: StepDef[] }>("/api/automations/draft", { description: plain });
      setSteps(d.steps.map(s => ({ ...s, _k: counter++ }) as DraftStep));
      if (!name.trim() && d.name) setName(d.name);
      if (!description.trim()) setDescription(plain.slice(0, 240));
    } catch (e) { setError(e instanceof Error ? e.message : "Could not draft steps."); }
    finally { setDrafting(false); }
  }
  async function save() {
    setSaving(true); setError("");
    try {
      const body = { name, description, access, steps: steps.map(({ _k, ...s }) => s) };
      const r = initial?.id ? await sendJson<{ id: string }>("/api/automations", { id: initial.id, ...body }, "PUT") : await sendJson<{ id: string }>("/api/automations", body);
      onSaved(r.id);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save."); }
    finally { setSaving(false); }
  }

  return (
    <Modal onClose={onClose} label={initial ? "Edit automation" : "Build an automation"} className="wide-modal">
      <ModalHead eyebrow="Automation builder" icon={<Workflow size={13} />} title={initial ? `Edit "${initial.name}"` : "Build an automation"} subtitle="Steps run in order. Use {{input}} for what the person types and {{last}} for the previous step's text." onClose={onClose} />
      <InlineError message={error} />
      {!initial && (<>
        <label className="field-label" htmlFor="auto-plain">Describe it in plain words (optional)</label>
        <textarea id="auto-plain" className="form-textarea" rows={2} maxLength={1500} value={plain} onChange={e => setPlain(e.target.value)} placeholder="e.g. When a customer complaint comes in, check our refund policy, draft a reply, and ask a manager to approve it." />
        <div style={{ margin: "6px 0 10px" }}><button type="button" className="secondary-btn" disabled={drafting || plain.trim().length < 10} onClick={draftFromWords}>{drafting ? "Drafting…" : "Draft the steps"}</button>
          <span className="muted-note"> This replaces the steps below. Nothing is saved until you review them and press save.</span></div>
      </>)}
      <label className="field-label" htmlFor="auto-name">Name</label>
      <input id="auto-name" className="form-input" value={name} maxLength={80} onChange={e => setName(e.target.value)} placeholder="e.g. Weekly pilot status to Slack" />
      <label className="field-label" htmlFor="auto-desc">Description (optional)</label>
      <input id="auto-desc" className="form-input" value={description} maxLength={240} onChange={e => setDescription(e.target.value)} placeholder="What does it do?" />
      <label className="field-label" htmlFor="auto-access">Who can use it</label>
      <select id="auto-access" className="form-input" value={access} onChange={e => setAccess(e.target.value as typeof access)}>
        {(Object.keys(ACCESS_LABEL) as (keyof typeof ACCESS_LABEL)[]).map(k => <option key={k} value={k}>{ACCESS_LABEL[k]}</option>)}
      </select>
      <div className="builder-viewbar"><div className="field-label">Steps</div><span className="spacer" />
        <div className="seg" role="group" aria-label="How to show the steps">
          <button type="button" className={view === "canvas" ? "on" : ""} aria-pressed={view === "canvas"} onClick={() => setView("canvas")}><Network size={14} /> Canvas</button>
          <button type="button" className={view === "list" ? "on" : ""} aria-pressed={view === "list"} onClick={() => setView("list")}><LayoutList size={14} /> List</button></div></div>
      {view === "canvas" && <FlowCanvas steps={steps} selected={selected} onSelect={setSelected} onAdd={add} onMove={moveTo} connectors={connectors} set={set}
        onRemove={i => { setSteps(x => x.filter((_, j) => j !== i)); setSelected(null); }} />}
      <ol className="builder-steps" hidden={view === "canvas"}>
        {steps.map((s, i) => {
          return (
            <li key={s._k} className="builder-step">
              <div className="builder-step-head"><span className={`flow-chip ${s.type}`}>{i + 1}. {TYPE_LABEL[s.type]}</span><span className="spacer" />
                <button className="icon-btn" aria-label="Move step up" onClick={() => move(i, -1)} disabled={i === 0}><ArrowUp size={15} /></button>
                <button className="icon-btn" aria-label="Move step down" onClick={() => move(i, 1)} disabled={i === steps.length - 1}><ArrowDown size={15} /></button>
                <button className="icon-btn danger-hover" aria-label="Remove step" onClick={() => setSteps(x => x.filter((_, j) => j !== i))}><Trash2 size={15} /></button></div>
              <StepEditor s={s} i={i} connectors={connectors} set={set} />
            </li>
          );
        })}
      </ol>
      <div className="builder-add" hidden={view === "canvas"}>
        <span>Add a step:</span>
        {(["retrieve", "ai", "condition", "approval", "action"] as const).map(t => <button key={t} className="secondary-btn small" onClick={() => add(t)} disabled={steps.length >= 12}><Plus size={13} /> {TYPE_LABEL[t]}</button>)}
      </div>
      {initial && versions.length > 0 && (
        <details className="version-list"><summary>Version history ({versions.length} earlier)</summary>
          <ul>{versions.map(v => <li key={v.version}><span>v{v.version} · {v.name} · {prettyDateTime(v.createdAt)}{v.savedBy ? ` · ${v.savedBy}` : ""}</span><button className="text-btn" onClick={() => restore(v.version)}><RotateCcw size={13} /> Restore</button></li>)}</ul></details>)}
      <div className="modal-actions"><button className="secondary-btn" onClick={onClose}>Cancel</button><button className="primary-btn" disabled={saving || name.trim().length < 2} onClick={save}>{saving ? "Saving…" : initial ? "Save new version" : "Save automation"}</button></div>
    </Modal>
  );
}
