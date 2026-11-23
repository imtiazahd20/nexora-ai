"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, ClipboardCheck, Globe2, Loader2, Plug, RefreshCw, Send, Unplug } from "lucide-react";
import { api, prettyDateTime, sendJson } from "@/lib/client/api";
import type { ActionLogEntry, Connector, ConnectorAction } from "@/lib/types";
import { Empty, InlineError, Modal, ModalHead, PageIntro } from "@/components/ui";
import type { AppContext } from "@/components/App";

export default function Integrations({ ctx }: { ctx: AppContext }) {
  const [connectors, setConnectors] = useState<Connector[] | null>(null);
  const [log, setLog] = useState<ActionLogEntry[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [actionFor, setActionFor] = useState<{ c: Connector; a: ConnectorAction } | null>(null);
  const isAdmin = ctx.can("connect");

  const load = useCallback(async () => {
    try {
      const d = await api<{ connectors: Connector[]; log: ActionLogEntry[] }>("/api/integrations");
      setConnectors(d.connectors); setLog(d.log);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not load connectors."); }
  }, []);
  useEffect(() => { load(); }, [load]);

  async function op(connectorId: string, kind: "connect" | "disconnect" | "sync") {
    if (kind === "disconnect" && !confirm("Disconnect this tool? The knowledge that came from it will be removed from the Knowledge hub.")) return;
    setBusy(`${kind}:${connectorId}`); setError("");
    try {
      if (kind === "connect") { await sendJson("/api/integrations", { op: "connect", connectorId }); await sendJson("/api/integrations", { op: "sync", connectorId }); ctx.notify("Connected and synced."); }
      else if (kind === "sync") { const r = await sendJson<{ total: number; added: number; updated: number; removed: number }>("/api/integrations", { op: "sync", connectorId }); ctx.notify(`Synced: ${r.added} new, ${r.updated} updated, ${r.removed} removed.`); }
      else { await sendJson("/api/integrations", { op: "disconnect", connectorId }); ctx.notify("Disconnected."); }
      await load(); await ctx.refresh();
    } catch (e) { setError(e instanceof Error ? e.message : "That did not work."); }
    finally { setBusy(""); }
  }

  const connected = connectors?.filter(c => c.status === "connected").length || 0;

  return (
    <div className="page-stack">
      <PageIntro eyebrow="Connect your stack" tone="red" title="Integration hub" text="Connect the tools your teams use. Their content becomes searchable knowledge, and agents can propose actions that an admin approves." />
      <InlineError message={error} onDismiss={() => setError("")} />
      <div className="integration-callout">
        <div className="callout-icon"><Plug size={21} /></div>
        <div><strong>Sandbox mode: safe to explore.</strong><p>These six connectors use realistic sample data about a fictional company. Syncing, search, permissions, approvals and the audit trail all work for real, but nothing connects to your actual Slack, Jira, Google, Microsoft, Salesforce or SAP accounts. Live connections arrive when you add your company&apos;s credentials.</p></div>
        <span className="coming-tag">{connected} connected</span>
      </div>
      {!isAdmin && <div className="info-strip"><Globe2 size={17} /><span>Only a workspace <strong>admin</strong> can connect, sync or disconnect tools. Editors can request actions.</span></div>}
      {!connectors && !error && <p className="muted-note"><Loader2 size={14} className="spin" /> Loading connectors…</p>}
      <div className="integration-grid">
        {connectors?.map(c => (
          <div key={c.id} className={`integration-card static ${c.status}`}>
            <div className={`integration-logo ${c.id}`}>{c.mark}</div>
            <div className="integration-copy">
              <strong>{c.name}</strong><p>{c.description}</p>
              <ul className="cap-list">{c.capabilities.map(cap => <li key={cap}><Check size={12} /> {cap}</li>)}</ul>
              {c.status === "connected" && <p className="sync-line">{c.documents} item{c.documents === 1 ? "" : "s"} in Knowledge · {c.lastSyncSummary ? "last sync " + c.lastSyncSummary.replace(/^\d+ items? · /, "") : "not synced yet"}{c.lastSyncAt ? ` · ${prettyDateTime(c.lastSyncAt)}` : ""}</p>}
              <div className="integration-actions">
                {c.status === "planned" && <span className="coming-tag">Planned · Phase {c.phase}</span>}
                {c.status === "available" && isAdmin && <button className="primary-btn small" disabled={!!busy} onClick={() => op(c.id, "connect")}>{busy === `connect:${c.id}` ? <Loader2 size={14} className="spin" /> : <Plug size={14} />} Connect sandbox</button>}
                {c.status === "available" && !isAdmin && <span className="coming-tag">Ask an admin to connect</span>}
                {c.status === "connected" && (<>
                  <span className="status-implemented">Connected · {c.mode}</span>
                  {isAdmin && <button className="secondary-btn small" disabled={!!busy} onClick={() => op(c.id, "sync")}>{busy === `sync:${c.id}` ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />} Sync now</button>}
                  {ctx.can("run") && c.actions?.map(a => <button key={a.id} className="secondary-btn small" onClick={() => setActionFor({ c, a })}><Send size={14} /> {a.label}</button>)}
                  {isAdmin && <button className="text-btn" disabled={!!busy} onClick={() => op(c.id, "disconnect")}><Unplug size={13} /> Disconnect</button>}
                </>)}
              </div>
            </div>
          </div>
        ))}
      </div>

      <div className="panel">
        <div className="panel-head"><div><h3>Sandbox activity <span className="count-badge">{log.length}</span></h3><p>Approved actions. In sandbox mode they are recorded here and nothing leaves NEXORA.</p></div><ClipboardCheck size={18} className="muted-icon" /></div>
        {log.length ? (
          <div className="table-wrap"><table>
            <thead><tr><th>Action</th><th>Reference</th><th>Mode</th><th>When</th></tr></thead>
            <tbody>{log.map(l => <tr key={l.id}><td><strong>{l.connectorId}.{l.action}</strong><div className="cell-sub">{l.result.summary}</div></td><td><code>{l.result.id}</code></td><td>{l.mode}</td><td>{prettyDateTime(l.createdAt)}</td></tr>)}</tbody>
          </table></div>
        ) : <Empty icon={<Send size={21} />} text="No actions yet. Connect a tool, choose one of its actions, and approve it in the Approvals inbox." />}
      </div>
      <div className="info-strip"><Globe2 size={17} /><span>Each live connector will use OAuth 2.0 with admin consent, encrypted token storage, scheduled sync and per-source access levels. Documents synced from a tool keep an access level (viewer, editor or admin), so search only returns what each person is allowed to read.</span></div>

      {actionFor && <ActionModal c={actionFor.c} a={actionFor.a} onClose={() => setActionFor(null)} onDone={(msg) => { setActionFor(null); ctx.notify(msg); ctx.refresh(); }} />}
    </div>
  );
}

function ActionModal({ c, a, onClose, onDone }: { c: Connector; a: ConnectorAction; onClose: () => void; onDone: (msg: string) => void }) {
  const [params, setParams] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit() {
    setBusy(true); setError("");
    try { await sendJson("/api/integrations", { op: "request_action", connectorId: c.id, actionId: a.id, params }); onDone("Sent to Approvals. An admin must approve it."); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not send the request."); }
    finally { setBusy(false); }
  }
  return (
    <Modal onClose={onClose} label={a.label}>
      <ModalHead eyebrow={`${c.name} · sandbox`} icon={<Send size={13} />} title={a.label} subtitle={`${a.description} This only creates a request; an admin approves it first.`} onClose={onClose} />
      <InlineError message={error} />
      {a.fields.map(f => (
        <div key={f.name}>
          <label className="field-label" htmlFor={`f-${f.name}`}>{f.label}</label>
          {f.multiline
            ? <textarea id={`f-${f.name}`} className="form-textarea" rows={4} value={params[f.name] || ""} onChange={e => setParams({ ...params, [f.name]: e.target.value })} placeholder={f.placeholder} />
            : <input id={`f-${f.name}`} className="form-input" value={params[f.name] || ""} onChange={e => setParams({ ...params, [f.name]: e.target.value })} placeholder={f.placeholder} />}
        </div>
      ))}
      <div className="modal-actions"><button className="secondary-btn" onClick={onClose}>Cancel</button><button className="primary-btn" disabled={busy} onClick={submit}>{busy ? "Sending…" : "Request approval"}</button></div>
    </Modal>
  );
}
