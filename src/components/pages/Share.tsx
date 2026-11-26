"use client";

import { useState } from "react";
import { Share2 } from "lucide-react";
import { sendJson } from "@/lib/client/api";
import { InlineError, Modal, ModalHead } from "@/components/ui";
import type { AppContext } from "@/components/App";

/** Copies an agent or automation into another workspace the person belongs to (they need the editor role there). */
export function ShareModal({ kind, id, name, ctx, onClose }: { kind: "agent" | "automation" | "folder"; id: string; name: string; ctx: AppContext; onClose: () => void }) {
  const options = (ctx.session.workspaces || []).filter(w => w.id !== ctx.session.workspace?.id && w.role !== "viewer");
  const [target, setTarget] = useState(options[0]?.id || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function share() {
    setBusy(true); setError("");
    try { const r = await sendJson<{ workspace: string }>("/api/share", { kind, id, targetWorkspaceId: target }); ctx.notify(`Shared a copy with ${r.workspace}.`); onClose(); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not share."); }
    finally { setBusy(false); }
  }
  return (
    <Modal onClose={onClose} label={`Share ${name}`}>
      <ModalHead eyebrow="Share" icon={<Share2 size={13} />} title={`Share "${name}"`} subtitle={kind === "folder" ? "Sends a separate copy of every document you can open in this folder to another workspace you belong to. Later changes do not travel." : "Sends a separate copy to another workspace you belong to. Later edits do not travel between the two copies."} onClose={onClose} />
      <InlineError message={error} />
      {options.length ? (<>
        <label className="field-label" htmlFor="share-target">Share with workspace</label>
        <select id="share-target" className="form-input" value={target} onChange={e => setTarget(e.target.value)}>{options.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
      </>) : <p className="muted-note">You are only in one workspace, or you are a viewer in the others. Create another workspace from the workspace menu in the sidebar to share between teams.</p>}
      <div className="modal-actions"><button className="secondary-btn" onClick={onClose}>Cancel</button><button className="primary-btn" disabled={busy || !target} onClick={share}>{busy ? "Sharing…" : "Share a copy"}</button></div>
    </Modal>
  );
}
