"use client";

import { useCallback, useEffect, useState } from "react";
import { api, sendJson } from "@/lib/client/api";
import { CopyButton, InlineError } from "@/components/ui";
import type { AppContext } from "@/components/App";

type Cfg = { enabled: boolean; key: string; title: string; welcome: string };
type Doc = { id: string; name: string; isPublic: boolean; eligible: boolean };

/** Admin settings for the website chat box: on/off, wording, the embed code and which documents it may use. */
export default function WidgetSettings({ ctx }: { ctx: AppContext }) {
  const [cfg, setCfg] = useState<Cfg | null>(null);
  const [docs, setDocs] = useState<Doc[]>([]);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try { const d = await api<{ widget: Cfg; documents: Doc[] }>("/api/widget/settings"); setCfg(d.widget); setDocs(d.documents); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not load."); }
  }, []);
  useEffect(() => { load(); }, [load]);

  async function save(patch: Partial<Cfg> & { newKey?: boolean }) {
    if (!cfg) return;
    const next = { ...cfg, ...patch }; setError("");
    try { await sendJson("/api/widget/settings", { kind: "widget", enabled: next.enabled, title: next.title, welcome: next.welcome, newKey: patch.newKey }, "PUT"); await load(); ctx.notify("Saved."); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not save."); }
  }
  async function toggleDoc(d: Doc) {
    setError("");
    try { await sendJson("/api/widget/settings", { kind: "document", id: d.id, isPublic: !d.isPublic }, "PUT"); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not change it."); }
  }
  if (!cfg) return <InlineError message={error} />;
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const snippet = `<script src="${origin}/widget.js" data-key="${cfg.key}" async></script>`;
  const publicCount = docs.filter(d => d.isPublic).length;
  return (
    <div className="page-stack">
      <InlineError message={error} onDismiss={() => setError("")} />
      <div className="panel">
        <div className="panel-head"><div><h3>Website chat box</h3><p>A small chat box for your public website. Visitors can ask questions and it answers <strong>only</strong> from the documents you tick below. Nothing else in NEXORA is visible to it, and visitor questions are not saved.</p></div></div>
        <label className="check-row"><input type="checkbox" checked={cfg.enabled} onChange={e => save({ enabled: e.target.checked })} /> Website chat is on</label>
        <label className="field-label" htmlFor="wc-title">Title</label>
        <input id="wc-title" className="form-input" maxLength={60} value={cfg.title} onChange={e => setCfg({ ...cfg, title: e.target.value })} onBlur={() => save({})} />
        <label className="field-label" htmlFor="wc-welcome">First message</label>
        <input id="wc-welcome" className="form-input" maxLength={200} value={cfg.welcome} onChange={e => setCfg({ ...cfg, welcome: e.target.value })} onBlur={() => save({})} />
        <p className="muted-note">Each chat answer uses your free AI quota. To protect it, the box stops after 300 questions an hour.</p>
      </div>
      <div className="panel">
        <div className="panel-head"><div><h3>Documents the chat may use <span className="count-badge">{publicCount}</span></h3><p>Only documents open to everyone can be ticked. Anything you tick can be quoted to anyone on the internet.</p></div></div>
        {!docs.length ? <p className="muted-note">No documents yet. Add some in the Knowledge hub.</p> : (
          <ul className="public-docs">{docs.map(d => (
            <li key={d.id}><label className="check-row"><input type="checkbox" checked={d.isPublic} disabled={!d.eligible && !d.isPublic} onChange={() => toggleDoc(d)} /> {d.name}{!d.eligible && !d.isPublic ? <small> (restricted, cannot be public)</small> : null}</label></li>))}</ul>)}
      </div>
      <div className="panel">
        <div className="panel-head"><div><h3>Add it to your website</h3><p>Paste this line just before the closing body tag of your site.</p></div></div>
        <code className="embed-code">{snippet}</code> <CopyButton text={snippet} />
        <p className="muted-note">The key in this line is not a password, but anyone with it can use the chat. If it is misused, make a new key (the old line then stops working).</p>
        <button className="secondary-btn" onClick={() => { if (confirm("Make a new key? The old embed line stops working.")) save({ newKey: true }); }}>Make a new key</button>
      </div>
    </div>
  );
}
