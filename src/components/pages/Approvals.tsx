"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, ClipboardCheck, Loader2, ShieldCheck, X } from "lucide-react";
import { api, prettyDateTime, sendJson } from "@/lib/client/api";
import type { ApprovalItem } from "@/lib/types";
import { Empty, InlineError, Markdown, PageIntro } from "@/components/ui";
import type { AppContext } from "@/components/App";

const SOURCE: Record<string, string> = { workflow_run: "Workflow", team_run: "Agent team", manual: "Requested by hand" };

export default function Approvals({ ctx }: { ctx: AppContext }) {
  const [items, setItems] = useState<ApprovalItem[] | null>(null);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState("");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const canDecide = ctx.can("approve");

  const load = useCallback(async () => {
    try { setItems(await api<ApprovalItem[]>("/api/approvals")); } catch (e) { setError(e instanceof Error ? e.message : "Could not load approvals."); }
  }, []);
  useEffect(() => { load(); }, [load]);

  async function decide(id: string, decision: "approve" | "reject") {
    setBusyId(id); setError("");
    try {
      const r = await sendJson<{ detail: string }>("/api/approvals", { id, decision, note: notes[id] || "" });
      ctx.notify(decision === "approve" ? "Approved." : "Rejected."); void r;
      await load(); ctx.refresh();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not record the decision."); }
    finally { setBusyId(""); }
  }

  const pending = (items || []).filter(i => i.status === "pending");
  const decided = (items || []).filter(i => i.status !== "pending");

  return (
    <div className="page-stack">
      <PageIntro eyebrow="Humans stay in charge" tone="red" title="Approvals" text="Agents and workflows can propose actions in your tools. Nothing happens until an admin says yes." />
      <InlineError message={error} onDismiss={() => setError("")} />
      {!canDecide && <div className="info-strip"><ShieldCheck size={17} /><span>You can see requests, but only a workspace <strong>admin</strong> can approve or reject them.</span></div>}
      <div className="panel">
        <div className="panel-head"><div><h3>Waiting for a decision <span className="count-badge">{pending.length}</span></h3><p>Check the details, then approve or reject.</p></div><ClipboardCheck size={18} className="muted-icon" /></div>
        {!items && <p className="muted-note"><Loader2 size={14} className="spin" /> Loading…</p>}
        {items && !pending.length && <Empty icon={<ClipboardCheck size={21} />} text="Nothing is waiting. Run the “Escalate a risk to Jira” workflow or an agent team to see requests appear here." />}
        <div className="approval-list">
          {pending.map(a => <ApprovalCard key={a.id} a={a} canDecide={canDecide} busy={busyId === a.id} note={notes[a.id] || ""} onNote={v => setNotes(n => ({ ...n, [a.id]: v }))} onDecide={d => decide(a.id, d)} />)}
        </div>
      </div>
      {decided.length > 0 && (
        <div className="panel">
          <div className="panel-head"><div><h3>Decided <span className="count-badge">{decided.length}</span></h3><p>The permanent record of who approved what.</p></div></div>
          <div className="table-wrap"><table>
            <thead><tr><th>Request</th><th>Decision</th><th>By</th><th>When</th></tr></thead>
            <tbody>{decided.map(a => (
              <tr key={a.id}><td><strong>{a.title}</strong><div className="cell-sub">{a.summary}</div></td>
                <td><span className={a.status === "approved" ? "status-implemented" : "status-failed"}>{a.status}</span></td>
                <td>{a.decidedByName || "—"}{a.decisionNote && <div className="cell-sub">“{a.decisionNote}”</div>}</td><td>{a.decidedAt ? prettyDateTime(a.decidedAt) : ""}</td></tr>
            ))}</tbody></table></div>
        </div>
      )}
    </div>
  );
}

function ApprovalCard({ a, canDecide, busy, note, onNote, onDecide }: { a: ApprovalItem; canDecide: boolean; busy: boolean; note: string; onNote: (v: string) => void; onDecide: (d: "approve" | "reject") => void }) {
  const p = a.payload as { connectorId?: string; actionId?: string; params?: Record<string, string>; preview?: string };
  return (
    <div className="approval-card">
      <div className="approval-top"><strong>{a.title}</strong><span className="sticker yellow tilt-r">{SOURCE[a.sourceType] || "Request"}</span></div>
      <small className="cell-sub">Requested by {a.requestedByName || "someone"} · {prettyDateTime(a.createdAt)}</small>
      {a.kind === "connector_action" && p.params && (
        <dl className="approval-params">
          <div><dt>Tool</dt><dd>{p.connectorId} → {p.actionId}</dd></div>
          {Object.entries(p.params).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
        </dl>
      )}
      {a.kind === "workflow_step" && (<>
        <p className="approval-summary">{a.summary}</p>
        {p.preview && <div className="step-output"><Markdown>{p.preview}</Markdown></div>}
      </>)}
      {a.kind === "connector_action" && <p className="sandbox-note">Sandbox mode: approving records the action in NEXORA&apos;s activity log. Nothing is sent to a real {p.connectorId} account.</p>}
      {canDecide && (
        <div className="approval-actions">
          <input className="form-input" placeholder="Optional note for the record" aria-label="Decision note" value={note} maxLength={500} onChange={e => onNote(e.target.value)} />
          <button className="primary-btn" disabled={busy} onClick={() => onDecide("approve")}>{busy ? <Loader2 size={15} className="spin" /> : <Check size={15} />} Approve</button>
          <button className="secondary-btn" disabled={busy} onClick={() => onDecide("reject")}><X size={15} /> Reject</button>
        </div>
      )}
    </div>
  );
}
