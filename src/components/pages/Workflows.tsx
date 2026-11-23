"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Activity, AlertTriangle, ArrowDown, ArrowUp, Check, CircleX, Clock, FileText, Hourglass, Loader2, Plus, RotateCcw, Search, Send,
  SkipForward, Sparkles, Trash2, Workflow, Zap
} from "lucide-react";
import { api, prettyDateTime, sendJson, ApiError, remove } from "@/lib/client/api";
import type { Connector, StepDef, WorkflowRun, WorkflowStep, WorkflowTemplate } from "@/lib/types";
import { CopyButton, InlineError, Markdown, Modal, ModalHead, PageIntro, SourceList, StatusBadge } from "@/components/ui";
import type { AppContext } from "@/components/App";

const ICONS: Record<string, typeof Search> = { search: Search, file: FileText, check: Check, sparkles: Sparkles, alert: AlertTriangle, send: Send, zap: Zap };
const TYPE_LABEL: Record<StepDef["type"], string> = { retrieve: "Search knowledge", ai: "AI writes", approval: "Human review", action: "Connector action" };

export default function Workflows({ ctx, active }: { ctx: AppContext; active: boolean }) {
  const [templates, setTemplates] = useState<WorkflowTemplate[]>([]);
  const [runs, setRuns] = useState<WorkflowRun[]>([]);
  const [selected, setSelected] = useState("research");
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [current, setCurrent] = useState<WorkflowRun | null>(null);
  const [builder, setBuilder] = useState(false);
  const canRun = ctx.can("run");

  const load = useCallback(async () => {
    try {
      const data = await api<{ templates: WorkflowTemplate[]; runs: WorkflowRun[] }>("/api/workflows");
      setTemplates(data.templates); setRuns(data.runs);
      setCurrent(c => c ? (data.runs.find(r => r.id === c.id) || c) : c);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not load workflows."); }
  }, []);
  useEffect(() => { if (active) load(); }, [active, load]);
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
        action={ctx.can("write") ? <button className="primary-btn" onClick={() => setBuilder(true)}><Plus size={16} /> Build an automation</button> : undefined} />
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
              {!template.builtin && canRun && <button className="text-btn" onClick={() => deleteCustom(template)}><Trash2 size={13} /> Delete</button>}
            </div>
          )}
          <label className="field-label" htmlFor="workflow-input">Your input</label>
          <textarea id="workflow-input" className="workflow-textarea" rows={5} maxLength={20000} value={input} onChange={e => setInput(e.target.value)} disabled={!canRun}
            onKeyDown={e => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) run(); }}
            placeholder={canRun ? (template?.placeholder || "Describe what you want the workflow to do…") : "Viewers can read results but not run automations."} />
          <button className="primary-btn run-workflow-btn" disabled={!input.trim() || busy || !canRun} onClick={run}>
            {busy ? <Loader2 size={16} className="spin" /> : <Zap size={16} />} {busy ? "Running workflow…" : "Run workflow"}
          </button>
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
      {builder && <Builder onClose={() => setBuilder(false)} onSaved={async (key) => { setBuilder(false); await load(); setSelected(key); ctx.notify("Automation saved."); }} />}
    </div>
  );
}

function StepList({ steps }: { steps: WorkflowStep[] }) {
  return (
    <ol className="step-list" aria-label="Execution steps">
      {steps.map((s, i) => (
        <li key={i} className={s.status}>
          {s.status === "completed" ? <Check size={13} /> : s.status === "failed" ? <CircleX size={13} /> : s.status === "waiting" ? <Hourglass size={13} /> : s.status === "skipped" ? <SkipForward size={13} /> : s.status === "running" ? <Loader2 size={13} className="spin" /> : <Clock size={13} />}
          <span>{s.name}{s.detail && <em className="step-detail">{s.detail}</em>}</span>
          <small>{s.status === "completed" || s.status === "failed" ? `${s.durationMs} ms` : s.status}</small>
        </li>
      ))}
    </ol>
  );
}

type DraftStep = StepDef & { _k: number };
let counter = 0;

function Builder({ onClose, onSaved }: { onClose: () => void; onSaved: (key: string) => void }) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [steps, setSteps] = useState<DraftStep[]>([{ type: "retrieve", _k: counter++ }, { type: "ai", instruction: "", _k: counter++ }]);
  const [connectors, setConnectors] = useState<Connector[]>([]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => { api<{ connectors: Connector[] }>("/api/integrations").then(d => setConnectors(d.connectors.filter(c => c.actions?.length))).catch(() => {}); }, []);

  const set = (i: number, patch: Partial<StepDef>) => setSteps(s => s.map((x, j) => j === i ? ({ ...x, ...patch } as DraftStep) : x));
  const move = (i: number, d: number) => setSteps(s => { const n = [...s]; const j = i + d; if (j < 0 || j >= n.length) return s; [n[i], n[j]] = [n[j], n[i]]; return n; });
  const add = (type: StepDef["type"]) => setSteps(s => {
    if (s.length >= 8) return s;
    const c = connectors[0];
    const step: DraftStep = type === "retrieve" ? { type, _k: counter++ }
      : type === "ai" ? { type, instruction: "", _k: counter++ }
      : type === "approval" ? { type, message: "", _k: counter++ }
      : { type: "action", connector: c?.id || "", action: c?.actions?.[0]?.id || "", params: {}, _k: counter++ };
    return [...s, step];
  });

  async function save() {
    setSaving(true); setError("");
    try {
      const body = { name, description, steps: steps.map(({ _k, ...s }) => s) };
      const r = await sendJson<{ id: string }>("/api/automations", body);
      onSaved(r.id);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save."); }
    finally { setSaving(false); }
  }

  return (
    <Modal onClose={onClose} label="Build an automation" className="wide-modal">
      <ModalHead eyebrow="Automation builder" icon={<Workflow size={13} />} title="Build an automation" subtitle="Steps run in order. Use {{input}} for what the person types and {{last}} for the previous step's text." onClose={onClose} />
      <InlineError message={error} />
      <label className="field-label" htmlFor="auto-name">Name</label>
      <input id="auto-name" className="form-input" value={name} maxLength={80} onChange={e => setName(e.target.value)} placeholder="e.g. Weekly pilot status to Slack" />
      <label className="field-label" htmlFor="auto-desc">Description (optional)</label>
      <input id="auto-desc" className="form-input" value={description} maxLength={240} onChange={e => setDescription(e.target.value)} placeholder="What does it do?" />
      <div className="field-label">Steps</div>
      <ol className="builder-steps">
        {steps.map((s, i) => {
          const conn = s.type === "action" ? connectors.find(c => c.id === s.connector) : undefined;
          const spec = conn?.actions?.find(a => a.id === (s.type === "action" ? s.action : ""));
          return (
            <li key={s._k} className="builder-step">
              <div className="builder-step-head"><span className={`flow-chip ${s.type}`}>{i + 1}. {TYPE_LABEL[s.type]}</span><span className="spacer" />
                <button className="icon-btn" aria-label="Move step up" onClick={() => move(i, -1)} disabled={i === 0}><ArrowUp size={15} /></button>
                <button className="icon-btn" aria-label="Move step down" onClick={() => move(i, 1)} disabled={i === steps.length - 1}><ArrowDown size={15} /></button>
                <button className="icon-btn danger-hover" aria-label="Remove step" onClick={() => setSteps(x => x.filter((_, j) => j !== i))}><Trash2 size={15} /></button></div>
              {s.type === "retrieve" && <p className="muted-note">Searches the Knowledge hub using the person&apos;s input. Only documents their role may open are used.</p>}
              {s.type === "ai" && <textarea className="form-textarea" rows={3} aria-label="Instruction for the AI" value={s.instruction} onChange={e => set(i, { instruction: e.target.value })} placeholder="Tell the AI what to write, e.g. Summarize in 5 bullets for the team." />}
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
            </li>
          );
        })}
      </ol>
      <div className="builder-add">
        <span>Add a step:</span>
        {(["retrieve", "ai", "approval", "action"] as const).map(t => <button key={t} className="secondary-btn small" onClick={() => add(t)} disabled={steps.length >= 8}><Plus size={13} /> {TYPE_LABEL[t]}</button>)}
      </div>
      <div className="modal-actions"><button className="secondary-btn" onClick={onClose}>Cancel</button><button className="primary-btn" disabled={saving || name.trim().length < 2} onClick={save}>{saving ? "Saving…" : "Save automation"}</button></div>
    </Modal>
  );
}
