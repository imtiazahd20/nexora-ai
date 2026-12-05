"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Headset, Loader2, Plus, Send, Sparkles, Trash2 } from "lucide-react";
import { api, prettyDateTime, sendJson } from "@/lib/client/api";
import { Empty, InlineError, Markdown, PageIntro } from "@/components/ui";
import type { AppContext } from "@/components/App";

type Reply = { id: string; userName: string; body: string; createdAt: string };
type Ticket = { id: string; userId: string; userName: string; category: string; subject: string; body: string; status: string; priority: string; suggestion: string; createdAt: string; replies: Reply[] };
const CATS: [string, string][] = [["it", "IT"], ["hr", "HR"], ["finance", "Finance"], ["facilities", "Facilities"], ["general", "General"]];
const STATUS: [string, string][] = [["open", "Open"], ["in_progress", "In progress"], ["resolved", "Resolved"]];
type CatItem = { id: string; name: string; description: string; category: string; builtin: boolean; fields: { label: string; required: boolean }[] };
const label = (list: [string, string][], k: string) => list.find(x => x[0] === k)?.[1] || k;

export default function ServiceDesk({ ctx }: { ctx: AppContext }) {
  const staff = ctx.can("write");
  const [tickets, setTickets] = useState<Ticket[] | null>(null);
  const [error, setError] = useState("");
  const [form, setForm] = useState({ category: "it", priority: "normal", subject: "", body: "" });
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState("all");
  const [reply, setReply] = useState<Record<string, string>>({});

  const load = useCallback(async () => { try { setTickets((await api<{ tickets: Ticket[] }>("/api/tickets")).tickets); } catch (e) { setError(e instanceof Error ? e.message : "Could not load tickets."); } }, []);
  useEffect(() => { load(); loadCatalog(); }, [load, loadCatalog]);

  const [catalog, setCatalog] = useState<CatItem[]>([]);
  const [picked, setPicked] = useState<CatItem | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [manage, setManage] = useState(false);
  const [draft, setDraft] = useState({ name: "", description: "", category: "it", questions: "" });
  const isAdmin = ctx.can("manage");
  async function loadCatalog() { try { setCatalog((await api<{ items: CatItem[] }>("/api/tickets/catalog")).items); } catch { /* shown by the main load */ } }
  async function submitRequest(e: React.FormEvent) {
    e.preventDefault(); if (!picked) return; setBusy(true); setError("");
    try {
      const r = await sendJson<{ suggestion: string }>("/api/tickets/request", { itemId: picked.id, answers });
      setPicked(null); setAnswers({}); await load();
      ctx.notify(r.suggestion ? "Request sent. A suggested answer is shown on it." : "Request sent. Someone will pick it up.");
    } catch (err) { setError(err instanceof Error ? err.message : "Could not send the request."); }
    finally { setBusy(false); }
  }
  async function addType(e: React.FormEvent) {
    e.preventDefault(); setError("");
    const fields = draft.questions.split("\n").map(l => l.trim()).filter(Boolean).map(l => ({ label: l.replace(/\*$/, "").trim(), required: l.endsWith("*") }));
    try { await sendJson("/api/tickets/catalog", { name: draft.name, description: draft.description, category: draft.category, fields }); setDraft({ name: "", description: "", category: "it", questions: "" }); await loadCatalog(); ctx.notify("Request type added."); }
    catch (err) { setError(err instanceof Error ? err.message : "Could not add it."); }
  }
  async function dropType(id: string) { try { await api(`/api/tickets/catalog?id=${encodeURIComponent(id)}`, { method: "DELETE" }); await loadCatalog(); } catch (err) { setError(err instanceof Error ? err.message : "Could not remove it."); } }

  async function create(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError("");
    try {
      const r = await sendJson<{ suggestion: string }>("/api/tickets", { action: "create", ...form });
      setForm({ ...form, subject: "", body: "" }); await load();
      ctx.notify(r.suggestion ? "Ticket sent. A suggested answer is shown on it." : "Ticket sent. Someone will pick it up.");
    } catch (err) { setError(err instanceof Error ? err.message : "Could not send the ticket."); }
    finally { setBusy(false); }
  }
  async function act(body: object) { setError(""); try { await sendJson("/api/tickets", body); await load(); } catch (err) { setError(err instanceof Error ? err.message : "Could not update."); } }
  async function send(id: string) { const text = (reply[id] || "").trim(); if (!text) return; await act({ action: "reply", id, body: text }); setReply(r => ({ ...r, [id]: "" })); }

  const shown = (tickets || []).filter(t => filter === "all" || t.status === filter);
  return (
    <div className="page-stack">
      <PageIntro eyebrow="Help for your team" tone="lime" title="Service desk" text={staff ? "Requests from your team. Reply, set the status and close them out." : "Ask IT, HR, Finance or Facilities for help. You get an instant suggested answer from company knowledge when one exists."} />
      <InlineError message={error} onDismiss={() => setError("")} />
      <div className="panel">
        <div className="panel-head"><div><h3>Request catalogue</h3><p>Pick what you need and answer a few quick questions, so the right team gets everything they need first time.</p></div>
          {isAdmin && <button type="button" className="text-btn" onClick={() => setManage(m => !m)}>{manage ? "Done" : "Manage request types"}</button>}</div>
        <div className="catalog-grid">
          {catalog.map(c => (
            <div key={c.id} className="catalog-card">
              <button type="button" className="catalog-pick" onClick={() => { setPicked(c); setAnswers({}); }}><strong>{c.name}</strong><small>{label(CATS, c.category)}{c.description ? ` · ${c.description}` : ""}</small></button>
              {manage && !c.builtin && <button type="button" className="icon-btn" aria-label={`Remove ${c.name}`} onClick={() => dropType(c.id)}><Trash2 size={14} /></button>}
            </div>))}
        </div>
        {picked && (
          <form className="catalog-form" onSubmit={submitRequest}>
            <h4>{picked.name}</h4>
            {picked.fields.map(f => (
              <div key={f.label}><label className="field-label" htmlFor={`cf-${f.label}`}>{f.label}{f.required ? "" : " (optional)"}</label>
                <input id={`cf-${f.label}`} className="form-input" maxLength={1000} value={answers[f.label] || ""} onChange={e => setAnswers({ ...answers, [f.label]: e.target.value })} required={f.required} /></div>))}
            <div style={{ display: "flex", gap: 8 }}><button className="primary-btn" disabled={busy}>{busy ? <Loader2 size={16} className="spin" /> : <Send size={16} />} Send request</button>
              <button type="button" className="secondary-btn" onClick={() => setPicked(null)}>Cancel</button></div>
          </form>)}
        {isAdmin && manage && (
          <form className="catalog-form" onSubmit={addType}>
            <h4>Add a request type{catalog.some(c => c.builtin) ? " (this replaces the starter list)" : ""}</h4>
            <div><label className="field-label" htmlFor="ct-name">Name</label><input id="ct-name" className="form-input" maxLength={80} value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} placeholder="e.g. Book a meeting room" required /></div>
            <div><label className="field-label" htmlFor="ct-team">Team</label><select id="ct-team" className="form-input" value={draft.category} onChange={e => setDraft({ ...draft, category: e.target.value })}>{CATS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
            <div><label className="field-label" htmlFor="ct-desc">Short description (optional)</label><input id="ct-desc" className="form-input" maxLength={200} value={draft.description} onChange={e => setDraft({ ...draft, description: e.target.value })} /></div>
            <div><label className="field-label" htmlFor="ct-q">Questions, one per line (add * at the end if required)</label><textarea id="ct-q" className="form-textarea" rows={4} value={draft.questions} onChange={e => setDraft({ ...draft, questions: e.target.value })} placeholder={"Which room?*\nDate and time*\nNumber of people"} required /></div>
            <button className="secondary-btn" disabled={draft.name.trim().length < 3 || !draft.questions.trim()}><Plus size={14} /> Add request type</button>
          </form>)}
      </div>

      <form className="panel" onSubmit={create}>
        <div className="panel-head"><div><h3>Something else?</h3><p>Describe what you need. Please leave out passwords and card numbers.</p></div></div>
        <div className="settings-grid">
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <div><label className="field-label" htmlFor="tk-cat">Team</label>
              <select id="tk-cat" className="form-input" value={form.category} onChange={e => setForm({ ...form, category: e.target.value })}>{CATS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
            <div><label className="field-label" htmlFor="tk-pri">Priority</label>
              <select id="tk-pri" className="form-input" value={form.priority} onChange={e => setForm({ ...form, priority: e.target.value })}><option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option></select></div>
          </div>
          <div><label className="field-label" htmlFor="tk-sub">Subject</label>
            <input id="tk-sub" className="form-input" maxLength={120} value={form.subject} onChange={e => setForm({ ...form, subject: e.target.value })} placeholder="e.g. How many leave days do I get?" /></div>
          <div><label className="field-label" htmlFor="tk-body">Details</label>
            <textarea id="tk-body" className="form-textarea" rows={4} maxLength={3000} value={form.body} onChange={e => setForm({ ...form, body: e.target.value })} placeholder="What happened, or what do you need?" /></div>
          <div><button className="primary-btn" disabled={busy || form.subject.trim().length < 3 || form.body.trim().length < 5}>{busy ? <Loader2 size={16} className="spin" /> : <Send size={16} />} Send request</button></div>
        </div>
      </form>

      <div className="tabs" role="tablist" aria-label="Filter tickets">
        {[["all", "All"], ...STATUS].map(([k, l]) => <button key={k} role="tab" aria-selected={filter === k} className={`tab ${filter === k ? "on" : ""}`} onClick={() => setFilter(k)}>{l}</button>)}
      </div>
      {!tickets ? <p className="muted-note"><Loader2 size={14} className="spin" /> Loading…</p>
        : !shown.length ? <Empty icon={<Headset />} text={staff ? "No requests here. New requests from your team will show up here." : "No requests here. When you send one it shows up here with its status."} />
        : shown.map(t => (
          <div className="panel" key={t.id}>
            <div className="panel-head"><div>
              <h3>{t.subject}</h3>
              <p>{label(CATS, t.category)} · {t.priority} priority · from {t.userName} · {prettyDateTime(t.createdAt)}</p></div>
              {staff
                ? <select className="form-input role-select" aria-label={`Status for ${t.subject}`} value={t.status} onChange={e => act({ action: "status", id: t.id, status: e.target.value })}>{STATUS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                : <span className={t.status === "resolved" ? "status-implemented" : "status-planned"}>{label(STATUS, t.status)}</span>}
            </div>
            <p style={{ whiteSpace: "pre-wrap" }}>{t.body}</p>
            {t.suggestion && <div className="info-strip"><Sparkles size={17} /><div><strong>Suggested answer</strong> <small>(from company knowledge, not yet checked by a person)</small><Markdown>{t.suggestion}</Markdown></div></div>}
            {t.replies.map(r => <div key={r.id} className="muted-note"><strong>{r.userName}</strong> · {prettyDateTime(r.createdAt)}<div style={{ whiteSpace: "pre-wrap" }}>{r.body}</div></div>)}
            {t.status !== "resolved" ? (
              <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                <input className="form-input" aria-label={`Reply to ${t.subject}`} maxLength={2000} value={reply[t.id] || ""} onChange={e => setReply(r => ({ ...r, [t.id]: e.target.value }))} onKeyDown={e => { if (e.key === "Enter") send(t.id); }} placeholder="Write a reply…" />
                <button type="button" className="secondary-btn" onClick={() => send(t.id)} disabled={!(reply[t.id] || "").trim()}>Reply</button>
              </div>
            ) : <p className="muted-note"><Check size={13} /> Resolved</p>}
          </div>
        ))}
    </div>
  );
}
