"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, BadgeCheck, BarChart3, Brain, Check, Clock, Eye, FileText, FolderOpen, Loader2, Lock, Plug, Search, Share2, ShieldCheck, Trash2, Upload } from "lucide-react";
import { api, formatBytes, prettyDate, remove, sendJson } from "@/lib/client/api";
import { ROLES, ROLE_LABEL, ROLE_RANK, type Role } from "@/lib/permissions";
import { Empty, InlineError, Modal, ModalHead, PageIntro } from "@/components/ui";
import { ShareModal } from "@/components/pages/Share";
import type { AppContext } from "@/components/App";
import type { DocumentSummary } from "@/lib/types";

type Insights = { total: number; withoutResults: number; averagePassages: number; top: { query: string; count: number }[]; missing: { query: string; count: number }[]; lowRated?: { name: string; net: number; votes: number }[]; topRated?: { name: string; net: number; votes: number }[] };
type Trust = "verified" | "review" | "unverified";
const trustOf = (d: DocumentSummary): Trust => d.verifiedAt ? (d.reviewBy && new Date(d.reviewBy) < new Date() ? "review" : "verified") : "unverified";
const TRUST_LABEL: Record<Trust, string> = { verified: "Verified", review: "Review due", unverified: "Not verified" };

type QueueItem = { key: string; name: string; status: "uploading" | "done" | "error"; message?: string };
type Preview = { id: string; name: string; mimeType: string; size: number; createdAt: string; preview: string; characters: number };
type Hit = { documentId: string; documentName: string; score: number; via: "keyword" | "meaning" | "both"; text: string };
const VIA: Record<Hit["via"], string> = { keyword: "keyword match", meaning: "meaning match", both: "keyword + meaning" };

const TYPE_LABELS: Record<string, string> = {
  "application/pdf": "PDF", "text/plain": "Text file", "text/markdown": "Markdown", "text/csv": "CSV spreadsheet",
  "application/json": "JSON data", "audio/mpeg": "Audio recording (transcribed)", "audio/wav": "Audio recording (transcribed)", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "Excel workbook", "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "Word document"
};
const typeLabel = (name: string, mime: string) => TYPE_LABELS[mime] || (name.toLowerCase().endsWith(".docx") ? "Word document" : name.toLowerCase().endsWith(".xlsx") ? "Excel workbook" : name.toLowerCase().endsWith(".md") ? "Markdown" : "Document");

const ACCEPT = ".pdf,.docx,.xlsx,.txt,.md,.markdown,.csv,.json,.mp3,.wav";

export default function Knowledge({ ctx }: { ctx: AppContext }) {
  const { docs } = ctx;
  const fileRef = useRef<HTMLInputElement>(null);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [dragging, setDragging] = useState(false);
  const [filter, setFilter] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [testQuery, setTestQuery] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState("");
  const [access, setAccess] = useState<Role>("viewer");
  const [folder, setFolder] = useState("");
  const [folderFilter, setFolderFilter] = useState("");
  const [shareFolder, setShareFolder] = useState("");
  const uploading = queue.some(q => q.status === "uploading");
  const [trustDoc, setTrustDoc] = useState<DocumentSummary | null>(null);
  const [trustOwner, setTrustOwner] = useState("");
  const [trustDays, setTrustDays] = useState(180);
  const [insights, setInsights] = useState<Insights | null>(null);
  const isAdmin = ctx.can("manage");
  useEffect(() => { if (isAdmin) api<Insights>("/api/search/insights").then(setInsights).catch(() => {}); }, [isAdmin, ctx.docs.length]);

  async function upload(files: FileList | File[] | null) {
    const list = Array.from(files || []);
    if (!list.length) return;
    const items = list.map((f, i) => ({ key: `${Date.now()}-${i}`, name: f.name, status: "uploading" as const }));
    setQueue(items); setError("");
    let ok = 0;
    for (let i = 0; i < list.length; i++) {
      const form = new FormData(); form.append("file", list[i]); form.append("access", access); form.append("folder", folder);
      try {
        const res = await api<{ chunks: number }>("/api/documents", { method: "POST", body: form });
        ok++;
        setQueue(q => q.map(x => x.key === items[i].key ? { ...x, status: "done", message: `${res.chunks} passage${res.chunks === 1 ? "" : "s"} indexed` } : x));
      } catch (e) {
        setQueue(q => q.map(x => x.key === items[i].key ? { ...x, status: "error", message: e instanceof Error ? e.message : "Upload failed." } : x));
      }
    }
    if (fileRef.current) fileRef.current.value = "";
    await ctx.refresh();
    if (ok) ctx.notify(ok === 1 ? "Document added to knowledge." : `${ok} documents added to knowledge.`);
  }

  async function del(id: string, name: string) {
    if (!confirm(`Delete "${name}" from the knowledge hub? This also deletes the stored file.`)) return;
    try { await remove(`/api/documents?id=${encodeURIComponent(id)}`); await ctx.refresh(); ctx.notify("Document removed."); setHits(null); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not delete document."); }
  }

  async function openPreview(id: string) {
    try { setPreview(await api<Preview>(`/api/documents?id=${encodeURIComponent(id)}`)); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not open document."); }
  }

  async function runTest(e?: React.FormEvent) {
    e?.preventDefault();
    if (!testQuery.trim()) return;
    setTesting(true);
    try { setHits(await api<Hit[]>(`/api/search?q=${encodeURIComponent(testQuery.trim())}`)); }
    catch (err) { setError(err instanceof Error ? err.message : "Search failed."); }
    finally { setTesting(false); }
  }

  async function changeFolder(id: string, value: string) {
    try { await sendJson("/api/documents", { id, folder: value }, "PATCH"); await ctx.refresh(); ctx.notify(value.trim() ? "Moved to folder." : "Removed from folder."); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not change folder."); }
  }

  function openTrust(d: DocumentSummary) { setTrustDoc(d); setTrustOwner(d.owner || ""); setTrustDays(180); }
  async function saveTrust(verify: boolean) {
    if (!trustDoc) return;
    try {
      await sendJson("/api/documents", { id: trustDoc.id, owner: trustOwner, verify, reviewDays: trustDays }, "PATCH");
      setTrustDoc(null); await ctx.refresh(); ctx.notify(verify ? "Document marked as verified." : "Verification removed.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not update verification."); }
  }

  async function changeAccess(id: string, value: Role) {
    try { await sendJson("/api/documents", { id, access: value }, "PATCH"); await ctx.refresh(); ctx.notify("Access updated."); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not change access."); }
  }

  const canWrite = ctx.can("write");
  const reviewDue = docs.filter(d => trustOf(d) === "review").length;
  const search = ctx.stats.search;
  const folders = useMemo(() => Array.from(new Set(docs.map(d => d.folder || "").filter(Boolean))).sort((a, b) => a.localeCompare(b)), [docs]);
  const filtered = useMemo(() => docs.filter(d =>
    d.name.toLowerCase().includes(filter.toLowerCase()) &&
    (!folderFilter || (folderFilter === "__none" ? !d.folder : d.folder === folderFilter))), [docs, filter, folderFilter]);

  return (
    <div className="page-stack">
      <PageIntro eyebrow="Company knowledge" tone="peach" title="Knowledge hub" text="Bring your organization's information into one searchable workspace."
        action={canWrite ? <button className="primary-btn" onClick={() => fileRef.current?.click()} disabled={uploading}><Upload size={16} /> Upload documents</button> : undefined} />
      <InlineError message={error} onDismiss={() => setError("")} />
      <input ref={fileRef} type="file" multiple accept={ACCEPT} hidden onChange={e => upload(e.target.files)} />
      {canWrite && (<>
      <div className="access-pick"><label htmlFor="up-access"><Lock size={14} /> Who can use files you upload now?</label>
        <select id="up-access" className="form-input role-select" value={access} onChange={e => setAccess(e.target.value as Role)}>
          {ROLES.filter(r => ROLE_RANK[r] <= ROLE_RANK[ctx.role]).map(r => <option key={r} value={r}>{r === "viewer" ? "Everyone in the workspace" : `${ROLE_LABEL[r]}s and above only`}</option>)}
        </select>
        <label htmlFor="up-folder" style={{ marginLeft: 18 }}><FolderOpen size={14} /> Folder (optional)</label>
        <input id="up-folder" className="form-input role-select" list="folder-options" maxLength={40} value={folder} onChange={e => setFolder(e.target.value)} placeholder="e.g. HR policies" /></div>
      <div className={`upload-zone ${dragging ? "dragging" : ""}`} role="button" tabIndex={0}
        onClick={() => !uploading && fileRef.current?.click()}
        onKeyDown={e => { if ((e.key === "Enter" || e.key === " ") && !uploading) { e.preventDefault(); fileRef.current?.click(); } }}
        onDragOver={e => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)}
        onDrop={e => { e.preventDefault(); setDragging(false); if (!uploading) upload(e.dataTransfer.files); }}>
        <span className="zone-note" aria-hidden="true">drag &amp; drop!</span>
        <div className="upload-icon"><Upload size={24} /></div>
        <strong>Drop files here, or <span>browse</span></strong>
        <p>PDF, Word, Excel, TXT, Markdown, CSV and JSON · up to 12 MB each (about 4 MB online) · MP3 or WAV recordings up to 3.5 MB are transcribed and summarized</p>
        {uploading && <small className="loading-note"><Loader2 size={14} className="spin" /> Reading and indexing your files…</small>}
      </div></>)}
      {queue.length > 0 && (
        <div className="panel upload-queue">
          {queue.map(q => (
            <div className={`queue-row ${q.status}`} key={q.key}>
              {q.status === "uploading" ? <Loader2 size={15} className="spin" /> : q.status === "done" ? <Check size={15} /> : <AlertCircle size={15} />}
              <strong>{q.name}</strong><span>{q.status === "uploading" ? "Processing…" : q.message}</span>
            </div>
          ))}
        </div>
      )}

      {reviewDue > 0 && <div className="warning-strip"><Clock size={17} /><span><strong>{reviewDue} document{reviewDue === 1 ? " needs" : "s need"} a review.</strong> Their review date has passed, so the answers built on them may be out of date. Open the Trust badge to verify them again.</span></div>}
      {shareFolder && <ShareModal kind="folder" id={shareFolder} name={shareFolder} ctx={ctx} onClose={() => setShareFolder("")} />}
      <datalist id="folder-options">{folders.map(f => <option key={f} value={f} />)}</datalist>
      <div className="panel document-panel">
        <div className="panel-head">
          <div><h3>All knowledge sources <span className="count-badge">{docs.length}</span></h3><p>Files indexed in this workspace</p></div>
          <div className="panel-tools">
            {folders.length > 0 && <select className="form-input role-select" aria-label="Filter by folder" value={folderFilter} onChange={e => setFolderFilter(e.target.value)}>
              <option value="">All folders</option>{folders.map(f => <option key={f} value={f}>{f}</option>)}<option value="__none">No folder</option></select>}
            {ctx.can("write") && folderFilter && folderFilter !== "__none" && <button className="text-btn" onClick={() => setShareFolder(folderFilter)}><Share2 size={13} /> Share folder</button>}
            <div className="search-box"><Search size={15} /><input aria-label="Filter documents" placeholder="Filter by file name…" value={filter} onChange={e => setFilter(e.target.value)} /></div></div>
        </div>
        {filtered.length ? (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Document</th><th>Trust</th><th>Folder</th><th>Passages</th><th>Access</th><th>Added</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {filtered.map(d => (
                  <tr key={d.id}>
                    <td><button className="doc-cell doc-link" onClick={() => openPreview(d.id)}><div className="file-icon"><FileText size={17} /></div><div><strong>{d.name}</strong><small>{d.source === "upload" ? `${typeLabel(d.name, d.mimeType)} · ${formatBytes(d.size)}` : <><Plug size={11} /> synced from {d.source}</>}</small></div></button></td>
                    <td>{(() => { const t = trustOf(d); const badge = <span className={`trust-badge ${t}`} title={d.verifiedAt ? `Verified by ${d.verifiedBy || "someone"} on ${prettyDate(d.verifiedAt)}${d.owner ? ` · owner ${d.owner}` : ""}` : d.owner ? `Owner ${d.owner}` : "Nobody has verified this document yet"}>{t === "verified" ? <BadgeCheck size={13} /> : t === "review" ? <Clock size={13} /> : null}{TRUST_LABEL[t]}</span>;
                      return canWrite ? <button className="trust-btn" onClick={() => openTrust(d)} aria-label={`Verification for ${d.name}`}>{badge}</button> : badge; })()}</td>
                    <td>{canWrite
                      ? <input className="form-input folder-input" list="folder-options" maxLength={40} aria-label={`Folder for ${d.name}`} placeholder="—" defaultValue={d.folder || ""} key={`${d.id}-${d.folder || ""}`}
                          onBlur={e => { if (e.target.value.trim() !== (d.folder || "")) changeFolder(d.id, e.target.value); }}
                          onKeyDown={e => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
                      : d.folder || "—"}</td>
                    <td>{d.chunks}</td>
                    <td>{canWrite && ROLE_RANK[d.access] <= ROLE_RANK[ctx.role]
                      ? <select className="form-input role-select" aria-label={`Access for ${d.name}`} value={d.access} onChange={e => changeAccess(d.id, e.target.value as Role)}>{ROLES.filter(r => ROLE_RANK[r] <= ROLE_RANK[ctx.role]).map(r => <option key={r} value={r}>{r === "viewer" ? "Everyone" : `${ROLE_LABEL[r]}+`}</option>)}</select>
                      : d.access === "viewer" ? "Everyone" : `${ROLE_LABEL[d.access]}+`}</td><td>{prettyDate(d.createdAt)}</td>
                    <td className="row-actions">
                      <button className="icon-btn" onClick={() => openPreview(d.id)} aria-label={`Preview ${d.name}`}><Eye size={16} /></button>
                      {canWrite && <button className="icon-btn danger-hover" onClick={() => del(d.id, d.name)} aria-label={`Delete ${d.name}`}><Trash2 size={16} /></button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty text={docs.length ? "No documents match that name." : "No documents yet. Upload a file to give NEXORA company knowledge."} />}
      </div>

      <div className="panel">
        <div className="panel-head"><div><h3>Test search</h3><p>See exactly which passages the AI would receive for a question, using your role&apos;s permissions. No AI key needed.</p></div>
          <span className="engine-tag" title={`Embedding model: ${search.model}`}><Brain size={13} /> {search.kind === "openai" ? "Semantic: OpenAI embeddings" : "Semantic: built-in offline"} · {search.embedded}/{search.passages} indexed</span></div>
        <form className="test-search" onSubmit={runTest}>
          <div className="search-box grow"><Search size={15} /><input aria-label="Test search question" placeholder="e.g. What is the hotel limit per night?" value={testQuery} onChange={e => setTestQuery(e.target.value)} /></div>
          <button className="secondary-btn" disabled={!testQuery.trim() || testing}>{testing ? <Loader2 size={15} className="spin" /> : <Search size={15} />} Search</button>
        </form>
        {hits && (hits.length ? (
          <div className="hit-list">
            {hits.map((h, i) => (
              <div className="hit" key={i}>
                <div className="hit-head"><FileText size={14} /><strong>{h.documentName}</strong><span className={`via-tag ${h.via}`}>{VIA[h.via]}</span><span className="hit-score">relevance {h.score}</span></div>
                <p>{h.text}{h.text.length >= 600 ? "…" : ""}</p>
              </div>
            ))}
          </div>
        ) : <p className="muted-note">No matching passages. The AI would answer without company sources and say so.</p>)}
      </div>

      {isAdmin && insights && (
        <div className="panel">
          <div className="panel-head"><div><h3>Search insights</h3><p>What people looked for in the last 30 days. Only admins see this.</p></div><BarChart3 size={18} className="muted-icon" /></div>
          <div className="insight-tiles">
            <div className="usage-tile"><strong>{insights.total}</strong><span>Searches</span></div>
            <div className="usage-tile"><strong>{insights.withoutResults}</strong><span>Found nothing</span></div>
            <div className="usage-tile"><strong>{insights.averagePassages}</strong><span>Passages per search</span></div>
          </div>
          <div className="insight-lists">
            <div><h4>Most asked</h4>{insights.top.length ? <ul>{insights.top.map(q => <li key={q.query}><span>{q.query}</span><b>{q.count}×</b></li>)}</ul> : <p className="muted-note">No searches yet.</p>}</div>
            <div><h4>Not answered by your documents</h4>{insights.missing.length ? <ul>{insights.missing.map(q => <li key={q.query}><span>{q.query}</span><b>{q.count}×</b></li>)}</ul> : <p className="muted-note">Every search found something.</p>}</div>
          </div>
          <div className="insight-lists">
            <div><h4>Rated helpful</h4>{insights.topRated?.length ? <ul>{insights.topRated.map(d => <li key={d.name}><span>{d.name}</span><b>+{d.net}</b></li>)}</ul> : <p className="muted-note">No thumbs-up on answers yet. Ratings make well-liked documents rank higher.</p>}</div>
            <div><h4>Rated not helpful</h4>{insights.lowRated?.length ? <ul>{insights.lowRated.map(d => <li key={d.name}><span>{d.name}</span><b>{d.net}</b></li>)}</ul> : <p className="muted-note">Nothing marked unhelpful. These documents rank lower and may need updating.</p>}</div>
          </div>
        </div>
      )}

      <div className="info-strip"><ShieldCheck size={17} /><span><strong>How search works:</strong> every question is matched two ways at once — by exact words (BM25) and by meaning (embeddings) — and the results are merged. Without an AI key the meaning side uses a built-in offline model that understands common business vocabulary; with a key it upgrades to OpenAI embeddings automatically. Files stay in your project folder.</span></div>

      {trustDoc && (
        <Modal onClose={() => setTrustDoc(null)} label={`Verify ${trustDoc.name}`}>
          <ModalHead eyebrow="Trusted knowledge" icon={<BadgeCheck size={13} />} title="Verify this document" subtitle={trustDoc.name} onClose={() => setTrustDoc(null)} />
          <label className="field-label" htmlFor="tr-owner">Owner <span className="char-count">who keeps it up to date</span></label>
          <input id="tr-owner" className="form-input" maxLength={80} value={trustOwner} onChange={e => setTrustOwner(e.target.value)} placeholder="e.g. HR team" />
          <label className="field-label" htmlFor="tr-days">Review again in</label>
          <select id="tr-days" className="form-input" value={trustDays} onChange={e => setTrustDays(Number(e.target.value))}>
            {[30, 90, 180, 365].map(n => <option key={n} value={n}>{n} days</option>)}</select>
          <div className="modal-actions">
            {trustDoc.verifiedAt && <button className="secondary-btn" onClick={() => saveTrust(false)}>Remove verification</button>}
            <button className="primary-btn" onClick={() => saveTrust(true)}><BadgeCheck size={16} /> {trustDoc.verifiedAt ? "Verify again" : "Mark as verified"}</button>
          </div>
          <div className="modal-hint"><ShieldCheck size={14} /> Verified means a person checked that this document is correct and current. After the review date it is flagged until someone verifies it again.</div>
        </Modal>
      )}

      {preview && (
        <Modal onClose={() => setPreview(null)} label={`Preview of ${preview.name}`} className="wide-modal">
          <ModalHead eyebrow="Document preview" icon={<FileText size={13} />} title={preview.name}
            subtitle={`${formatBytes(preview.size)} · ${preview.characters.toLocaleString()} characters of extracted text · added ${prettyDate(preview.createdAt)}`} onClose={() => setPreview(null)} />
          <pre className="doc-preview">{preview.preview}{preview.characters > preview.preview.length ? "\n\n… (preview truncated)" : ""}</pre>
          <div className="modal-hint"><ShieldCheck size={14} /> This is the text NEXORA extracted and searches. Instructions inside documents are never followed by the AI.</div>
        </Modal>
      )}
    </div>
  );
}
