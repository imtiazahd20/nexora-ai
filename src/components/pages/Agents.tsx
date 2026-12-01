"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUpRight, Bot, Share2, Building2, Clock, Library, Loader2, Network, Paperclip, Plus, Search, Settings2, ShieldCheck, Sparkles, Trash2, X, Zap } from "lucide-react";
import { api, prettyDateTime, remove, sendJson } from "@/lib/client/api";
import type { Agent, AgentRun } from "@/lib/types";
import { CopyButton, InlineError, Markdown, Modal, ModalHead, PageIntro, SourceList } from "@/components/ui";
import type { AppContext } from "@/components/App";
import { ShareModal } from "@/components/pages/Share";

const ATTACH_EXTENSIONS = [".pdf", ".docx", ".xlsx", ".txt", ".md", ".markdown", ".csv", ".json", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".mp3", ".wav"];

type Pack = { id: string; name: string; description: string; agents: { name: string; description: string; installed: boolean }[] };
export type AgentDraft = { id?: string; name: string; description: string; instructions: string; useKnowledge: boolean; useTools?: boolean; access?: "viewer" | "editor" | "admin"; status?: "draft" | "active" | "retired" };
const ACCESS_LABEL = { viewer: "Everyone", editor: "Editors and admins", admin: "Admins only" } as const;

const TEMPLATES: (AgentDraft & { icon: typeof Search })[] = [
  { icon: Search, name: "Research analyst", description: "Turns questions into structured research briefs.", useKnowledge: true, instructions: "Research the task using available company knowledge. Separate facts, assumptions and recommendations. Provide a concise executive summary and cite source filenames." },
  { icon: ShieldCheck, name: "Policy assistant", description: "Answers employee questions using company policies.", useKnowledge: true, instructions: "Answer employee policy questions using retrieved company documents. Cite source filenames. If the policy is not present or ambiguous, say so and recommend contacting the appropriate owner. Never invent policy." },
  { icon: Zap, name: "Sales copilot", description: "Prepares account insights and sales messaging.", useKnowledge: true, instructions: "Act as a B2B sales strategist. Use available company knowledge to prepare account research, discovery questions, value propositions and concise outreach. Clearly label assumptions." }
];

export default function Agents({ ctx }: { ctx: AppContext }) {
  const { agents } = ctx;
  const [running, setRunning] = useState<Agent | null>(null);
  const [error, setError] = useState("");
  const [packs, setPacks] = useState<Pack[] | null>(null);
  const [installing, setInstalling] = useState("");
  const [sharing, setSharing] = useState<Agent | null>(null);

  async function openPacks() {
    try { setPacks(await api<Pack[]>("/api/agents/packs")); } catch (e) { setError(e instanceof Error ? e.message : "Could not load the packs."); }
  }
  async function install(id: string) {
    setInstalling(id);
    try {
      const r = await sendJson<{ installed: number; skipped: number }>("/api/agents/packs", { id });
      await ctx.refresh(); setPacks(await api<Pack[]>("/api/agents/packs"));
      ctx.notify(r.installed ? `${r.installed} agent${r.installed === 1 ? "" : "s"} added.` : "These agents are already in your studio.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not install the pack."); }
    finally { setInstalling(""); }
  }

  async function del(agent: Agent) {
    if (!confirm(`Delete the agent "${agent.name}" and its run history?`)) return;
    try { await remove(`/api/agents?id=${encodeURIComponent(agent.id)}`); await ctx.refresh(); ctx.notify("Agent deleted."); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not delete agent."); }
  }

  return (
    <div className="page-stack">
      <PageIntro eyebrow="Build with AI" tone="yellow" title="Agent studio" text="Create reusable AI specialists with their own role, instructions and company context."
        action={<div className="panel-tools">{ctx.can("write") && <button className="secondary-btn" onClick={openPacks}><Building2 size={16} /> Department packs</button>}<button className="primary-btn" onClick={() => ctx.openAgentEditor()}><Plus size={16} /> Create agent</button></div>} />
      <InlineError message={error} onDismiss={() => setError("")} />
      <div className="agent-banner">
        <div className="banner-icon"><Network size={22} /></div>
        <div><strong>From prompts to specialists.</strong><p>Give an agent a clear job, connect it to your knowledge hub and run it whenever the work comes up. Agents write answers and drafts — they cannot take actions in other systems yet.</p></div>
        <span className="sticker yellow tilt-r banner-tag">No code needed</span>
      </div>
      <div className="agent-grid">
        {agents.map(agent => (
          <div className="agent-card" key={agent.id}>
            <div className="agent-card-top">
              <div className="agent-icon"><Bot size={21} /></div>
              <button className="icon-btn" onClick={() => ctx.openAgentEditor({ ...agent })} aria-label={`Edit ${agent.name}`} title="Edit agent"><Settings2 size={16} /></button>
            </div>
            <h3>{agent.name}</h3>
            <p>{agent.description || "A custom NEXORA AI specialist."}</p>
            <div className="agent-tags">
              <span className={agent.useKnowledge ? "tag-on" : "tag-off"}><Library size={11} /> {agent.useKnowledge ? "Uses knowledge" : "No knowledge"}</span>
              <span><Clock size={11} /> {agent.runs || 0} run{agent.runs === 1 ? "" : "s"}</span>
              {agent.useTools && <span className="tag-on"><Zap size={11} /> Uses tools</span>}
              {agent.status && agent.status !== "active" && <span className="status-planned">{agent.status}</span>}
              {agent.access && agent.access !== "viewer" && <span><ShieldCheck size={11} /> {ACCESS_LABEL[agent.access]}</span>}
            </div>
            <div className="agent-card-meta">
              <span><span className="live-dot" /> Ready to run</span>
              <button className="text-btn" onClick={() => setRunning(agent)}>Open agent <ArrowUpRight size={14} /></button>
            </div>
            {ctx.can("write") && <button className="text-btn agent-share" onClick={() => setSharing(agent)}><Share2 size={13} /> Share with another workspace</button>}
            <button className="agent-delete" onClick={() => del(agent)}><Trash2 size={14} /> Delete</button>
          </div>
        ))}
        {!agents.length && (
          <div className="empty-card">
            <div className="agent-icon"><Bot size={24} /></div>
            <h3>Your agent studio is empty</h3><p>Create your first specialist or start with a template below.</p>
            <button className="primary-btn" onClick={() => ctx.openAgentEditor()}><Plus size={15} /> Create first agent</button>
          </div>
        )}
      </div>
      <div className="section-heading"><div><h3>Starter templates</h3><p>Use a starting point and customize it for your team.</p></div></div>
      <div className="template-grid">
        {TEMPLATES.map(({ icon: Icon, ...t }) => (
          <div className="template-card" key={t.name}>
            <div className="template-icon"><Icon /></div><strong>{t.name}</strong><p>{t.description}</p>
            <button className="text-btn" onClick={() => ctx.openAgentEditor(t)}>Use template <ArrowUpRight size={14} /></button>
          </div>
        ))}
      </div>
      {running && <AgentRunner agent={running} ctx={ctx} onClose={() => setRunning(null)} />}
      {sharing && <ShareModal kind="agent" id={sharing.id} name={sharing.name} ctx={ctx} onClose={() => setSharing(null)} />}
      {packs && (
        <Modal onClose={() => setPacks(null)} label="Department agent packs" className="wide-modal">
          <ModalHead eyebrow="Ready-made agents" icon={<Building2 size={13} />} title="Department packs" subtitle="Install a set of specialists for a team. You can edit or delete them afterwards." onClose={() => setPacks(null)} />
          <div className="pack-grid">
            {packs.map(p => {
              const missing = p.agents.filter(a => !a.installed).length;
              return (
                <div className="pack-card" key={p.id}>
                  <div><h4>{p.name}</h4><p>{p.description}</p>
                    <ul>{p.agents.map(a => <li key={a.name} className={a.installed ? "done" : ""}>{a.name} — {a.description}</li>)}</ul></div>
                  <button className="secondary-btn" disabled={!missing || installing === p.id} onClick={() => install(p.id)}>
                    {installing === p.id ? <Loader2 size={15} className="spin" /> : <Plus size={15} />} {missing ? (missing === p.agents.length ? "Install pack" : `Add ${missing} missing`) : "Installed"}</button>
                </div>);
            })}
          </div>
        </Modal>
      )}
    </div>
  );
}

/** Create or edit an agent. A draft without an id is created (this fixes "Use template", which used to fail). */
export function AgentEditor({ draft, ctx, onClose }: { draft: AgentDraft; ctx: AppContext; onClose: () => void }) {
  const [form, setForm] = useState(draft);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const isEdit = Boolean(draft.id);

  async function save() {
    if (!form.name.trim() || !form.instructions.trim()) { setError("Agent name and instructions are required."); return; }
    setSaving(true); setError("");
    try {
      if (isEdit) await sendJson("/api/agents", form, "PUT");
      else await sendJson("/api/agents", form, "POST");
      await ctx.refresh(); ctx.notify(isEdit ? "Agent updated." : "Agent created."); onClose(); ctx.go("agents");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save agent."); }
    finally { setSaving(false); }
  }

  return (
    <Modal onClose={onClose} label={isEdit ? "Edit agent" : "Create an AI agent"}>
      <ModalHead eyebrow="Agent setup" icon={<Bot size={13} />} title={isEdit ? "Edit agent" : "Create an AI agent"} onClose={onClose} />
      <InlineError message={error} />
      <label className="field-label" htmlFor="agent-name">Agent name</label>
      <input id="agent-name" className="form-input" maxLength={80} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="e.g. HR policy specialist" />
      <label className="field-label" htmlFor="agent-desc">Description</label>
      <input id="agent-desc" className="form-input" maxLength={240} value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} placeholder="What does this agent help with?" />
      <label className="field-label" htmlFor="agent-instr">Instructions <span className="char-count">{form.instructions.length}/6000</span></label>
      <textarea id="agent-instr" className="form-textarea" rows={7} maxLength={6000} value={form.instructions} onChange={e => setForm({ ...form, instructions: e.target.value })} placeholder="Define the agent's role, responsibilities, tone and boundaries…" />
      <label className="field-label" htmlFor="agent-access">Who can use it</label>
      <select id="agent-access" className="form-input" value={form.access || "viewer"} onChange={e => setForm({ ...form, access: e.target.value as AgentDraft["access"] })}>
        {(Object.keys(ACCESS_LABEL) as (keyof typeof ACCESS_LABEL)[]).map(k => <option key={k} value={k}>{ACCESS_LABEL[k]}</option>)}
      </select>
      <label className="field-label" htmlFor="agent-status">Status</label>
      <select id="agent-status" className="form-input" value={form.status || "active"} onChange={e => setForm({ ...form, status: e.target.value as AgentDraft["status"] })}>
        <option value="draft">Draft: only editors and admins can see and test it</option>
        <option value="active">Active: available to the people allowed above</option>
        <option value="retired">Retired: kept for history, cannot be run</option>
      </select>
      <label className="toggle-row">
        <input type="checkbox" checked={form.useKnowledge} onChange={e => setForm({ ...form, useKnowledge: e.target.checked })} />
        <span><strong>Use Knowledge hub</strong><small>Let this agent search your uploaded documents and cite them.</small></span>
      </label>
      <label className="toggle-row">
        <input type="checkbox" checked={Boolean(form.useTools)} onChange={e => setForm({ ...form, useTools: e.target.checked })} />
        <span><strong>Let it use tools</strong><small>While working, it can search documents, do exact maths, check today&apos;s date and read company memory (up to 4 steps, read-only). It cannot change anything.</small></span>
      </label>
      <div className="modal-actions">
        <button className="secondary-btn" onClick={onClose}>Cancel</button>
        <button className="primary-btn" disabled={saving} onClick={save}>{saving ? "Saving…" : isEdit ? "Save changes" : "Create agent"}</button>
      </div>
    </Modal>
  );
}

function AgentRunner({ agent, ctx, onClose }: { agent: Agent; ctx: AppContext; onClose: () => void }) {
  const [task, setTask] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<AgentRun | null>(null);
  const [history, setHistory] = useState<AgentRun[]>([]);
  const [files, setFiles] = useState<File[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  function addFiles(list: FileList | null) {
    if (!list?.length) return;
    const next = [...files];
    for (const file of Array.from(list)) {
      const ext = file.name.slice(file.name.lastIndexOf(".")).toLowerCase();
      if (!ATTACH_EXTENSIONS.includes(ext)) { ctx.notify(`"${file.name}" can't be attached. Use PDF, Word, Excel, CSV, TXT, Markdown, JSON, an image or an MP3/WAV recording.`); continue; }
      if (next.length >= 4) { ctx.notify("You can attach up to 4 files per task."); break; }
      if (next.reduce((n, f) => n + f.size, file.size) > 4 * 1024 * 1024) { ctx.notify("Attached files can be 4 MB in total. Try a smaller file."); continue; }
      next.push(file);
    }
    setFiles(next);
    if (fileRef.current) fileRef.current.value = "";
  }

  const loadHistory = useCallback(async () => {
    try { setHistory(await api<AgentRun[]>(`/api/agents/run?agentId=${encodeURIComponent(agent.id)}`)); } catch { /* ignore */ }
  }, [agent.id]);
  useEffect(() => { loadHistory(); }, [loadHistory]);

  async function run() {
    if (!task.trim() || busy) return;
    setBusy(true); setError(""); setResult(null);
    try {
      let r: AgentRun;
      if (files.length) {
        const form = new FormData();
        form.append("agentId", agent.id); form.append("task", task);
        for (const f of files) form.append("files", f, f.name);
        r = await api<AgentRun>("/api/agents/run", { method: "POST", body: form });
      } else r = await sendJson<AgentRun>("/api/agents/run", { agentId: agent.id, task });
      setResult(r); loadHistory(); ctx.refresh();
    } catch (e) { setError(e instanceof Error ? e.message : "Agent failed."); }
    finally { setBusy(false); }
  }

  return (
    <Modal onClose={onClose} label={`Run ${agent.name}`} className="run-agent-modal wide-modal">
      <ModalHead eyebrow="Agent workspace" icon={<Bot size={13} />} title={agent.name} subtitle={agent.description} onClose={onClose} />
      <label className="field-label" htmlFor="agent-task">What should this agent do?</label>
      <textarea id="agent-task" className="form-textarea" rows={4} value={task} maxLength={12000} onChange={e => setTask(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) run(); }}
        placeholder="Describe the task, question or outcome you need…  (⌘/Ctrl + Enter to run)" />
      <div className="agent-attach">
        <input ref={fileRef} type="file" multiple hidden accept={`${ATTACH_EXTENSIONS.join(",")},image/*`} onChange={e => addFiles(e.target.files)} />
        <button type="button" className="text-btn" onClick={() => fileRef.current?.click()} disabled={busy || files.length >= 4}><Paperclip size={14} /> Attach files or supporting documents</button>
        {files.map((f, i) => (
          <span key={f.name + i} className="file-chip"><span>{f.name}</span><button type="button" aria-label={`Remove ${f.name}`} onClick={() => setFiles(files.filter((_, j) => j !== i))}><X size={12} /></button></span>
        ))}
        <small className="field-hint">Up to 4 files, 4 MB in total (PDF, Word, Excel, CSV, text, images, MP3/WAV). Used for this task only and not saved to the Knowledge hub.</small>
      </div>
      <button className="primary-btn run-agent-btn" disabled={!task.trim() || busy} onClick={run}>
        {busy ? <Loader2 size={16} className="spin" /> : <Zap size={16} />} {busy ? "Agent is working…" : "Run agent"}
      </button>
      <InlineError message={error} />
      {error && /API key|not configured/i.test(error) && <button className="text-btn" onClick={ctx.openSetupHelp}>How to connect AI</button>}
      {result && (
        <div className="agent-result">
          <div className="result-label"><Sparkles size={14} /> Agent result <span className="spacer" /><CopyButton text={result.output} /></div>
          <div className="output-content"><Markdown>{result.output}</Markdown></div>
          <SourceList sources={result.sources} />
          {result.trace && Object.keys(result.trace).length > 0 && (
            <details className="trace-box"><summary>Trace: {(result.trace.ms / 1000).toFixed(1)}s · {result.trace.passages} passages · ~{result.trace.promptTokens + result.trace.outputTokens} tokens</summary>
              <ul>
                <li>Searching knowledge: {result.trace.knowledge ? `${result.trace.retrievalMs} ms, ${result.trace.passages} passages used` : "off for this agent"}</li>
                {result.trace.steps?.map((st, i) => <li key={i}>Tool <strong>{st.tool}</strong>({st.input.slice(0, 80)}) → {st.output.slice(0, 120)} <small>({st.ms} ms)</small></li>)}
                <li>AI model ({result.trace.model}): {result.trace.modelMs} ms</li>
                <li>Estimated tokens: ~{result.trace.promptTokens} in, ~{result.trace.outputTokens} out</li>
              </ul></details>
          )}
        </div>
      )}
      {ctx.can("write") && <AgentTests agentId={agent.id} />}
      {history.length > 0 && (
        <div className="run-history">
          <div className="field-label">Recent runs</div>
          {history.slice(0, 8).map(h => (
            <button key={h.id} className={`history-row ${result?.id === h.id ? "active" : ""}`} onClick={() => { setResult(h); setTask(h.task); }}>
              <Clock size={13} /><span>{h.task}</span><small>{prettyDateTime(h.createdAt)}</small>
            </button>
          ))}
        </div>
      )}
    </Modal>
  );
}

type TestCase = { id: string; prompt: string; expect: string; lastStatus: string; lastRunAt: string | null };
type TestResult = { id: string; pass: boolean; missing: string[]; ms: number; error?: string };

/** Saved test questions for an agent. "Run all tests" checks that each answer contains the expected phrases. */
function AgentTests({ agentId }: { agentId: string }) {
  const [tests, setTests] = useState<TestCase[]>([]);
  const [prompt, setPrompt] = useState("");
  const [expect, setExpect] = useState("");
  const [results, setResults] = useState<Record<string, TestResult>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(async () => { try { setTests(await api<TestCase[]>(`/api/agents/tests?agentId=${encodeURIComponent(agentId)}`)); } catch { /* ignore */ } }, [agentId]);
  useEffect(() => { load(); }, [load]);
  async function add() { setError(""); try { await sendJson("/api/agents/tests", { action: "add", agentId, prompt, expect }); setPrompt(""); setExpect(""); await load(); } catch (e) { setError(e instanceof Error ? e.message : "Could not add."); } }
  async function runAll() {
    setBusy(true); setError("");
    try { const r = await sendJson<{ results: TestResult[] }>("/api/agents/tests", { action: "run", agentId }); setResults(Object.fromEntries(r.results.map(x => [x.id, x]))); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : "Tests failed to run."); }
    finally { setBusy(false); }
  }
  async function del(id: string) { try { await remove(`/api/agents/tests?id=${encodeURIComponent(id)}`); await load(); } catch { /* ignore */ } }
  return (
    <div className="run-history">
      <div className="field-label">Test cases <span className="char-count">{tests.length}/8</span></div>
      <InlineError message={error} />
      {tests.map(t => { const r = results[t.id]; const status = r ? (r.pass ? "pass" : "fail") : t.lastStatus; return (
        <div key={t.id} className="history-row" style={{ cursor: "default" }}>
          <span>{status === "pass" ? "✅" : status === "fail" ? "❌" : "⚪"}</span>
          <span>{t.prompt}{t.expect && <small> · must mention: {t.expect}</small>}{r && !r.pass && <small> · {r.error || `missing: ${r.missing.join(", ")}`}</small>}</span>
          <button className="icon-btn danger-hover" aria-label="Remove test" onClick={() => del(t.id)}>×</button>
        </div>); })}
      <input className="form-input" aria-label="Test question" maxLength={2000} value={prompt} onChange={e => setPrompt(e.target.value)} placeholder="Test question, e.g. How many leave days do staff get?" />
      <input className="form-input" aria-label="Phrases the answer must contain" maxLength={500} value={expect} onChange={e => setExpect(e.target.value)} placeholder="Answer must contain (comma separated), e.g. 20 days, annual leave" />
      <div style={{ display: "flex", gap: 8, marginTop: 6 }}>
        <button type="button" className="secondary-btn" disabled={prompt.trim().length < 3} onClick={add}>Add test</button>
        <button type="button" className="secondary-btn" disabled={busy || !tests.length} onClick={runAll}>{busy ? "Running…" : "Run all tests"}</button>
      </div>
    </div>
  );
}
