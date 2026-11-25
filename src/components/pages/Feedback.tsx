"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MessageSquarePlus, Send, ThumbsUp } from "lucide-react";
import { api, prettyDateTime, sendJson } from "@/lib/client/api";
import { Empty, PageIntro } from "@/components/ui";
import type { AppContext } from "@/components/App";
import type { FeedbackCategory, FeedbackData, FeedbackMessage, FeedbackStatus } from "@/lib/types";

const CATS: { key: FeedbackCategory; label: string }[] = [{ key: "idea", label: "Idea" }, { key: "bug", label: "Bug" }, { key: "praise", label: "Praise" }];
const STATUSES: FeedbackStatus[] = ["new", "planned", "done"];
const STATUS_LABEL: Record<FeedbackStatus, string> = { new: "New", planned: "Planned", done: "Done" };

/** Splits message text so tagged names ("@Sara Rahman") can be highlighted. */
function parts(text: string, names: string[]) {
  if (!names.length) return [{ t: text, tag: false }];
  const escaped = [...names].sort((a, b) => b.length - a.length).map(n => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const re = new RegExp(`(@(?:${escaped.join("|")}))(?![\\p{L}\\p{N}])`, "giu");
  return text.split(re).map((t, i) => ({ t, tag: i % 2 === 1 })).filter(p => p.t);
}

export default function Feedback({ ctx }: { ctx: AppContext }) {
  const [data, setData] = useState<FeedbackData | null>(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<"all" | FeedbackCategory>("all");
  const [cat, setCat] = useState<FeedbackCategory>("idea");
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [pick, setPick] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try { setData(await api<FeedbackData>("/api/feedback")); setError(""); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not load feedback."); }
  }, []);
  useEffect(() => { load(); const t = setInterval(load, 20000); return () => clearInterval(t); }, [load]);

  const tail = /(?:^|\s)@([\p{L}\p{N} ]{0,40})$/u.exec(draft);
  const matches = useMemo(() => {
    if (!tail || !data || dismissed) return [];
    const q = tail[1].toLowerCase();
    return data.people.filter(p => p.id !== ctx.session.user?.id && p.name.toLowerCase().includes(q)).slice(0, 6);
  }, [tail, data, dismissed, ctx.session.user?.id]);

  const choose = (name: string) => { setDraft(d => d.replace(/@[\p{L}\p{N} ]*$/u, `@${name} `)); setPick(0); inputRef.current?.focus(); };
  const onChange = (v: string) => { setDraft(v); setPick(0); setDismissed(false); };

  async function send() {
    if (draft.trim().length < 2 || sending) return;
    setSending(true);
    try {
      const r = await sendJson<{ tagged: string[] }>("/api/feedback", { body: draft.trim(), category: cat });
      setDraft("");
      ctx.notify(r.tagged.length ? `Sent. ${r.tagged.join(", ")} will be notified.` : "Thanks! Your feedback was sent.");
      await load();
    } catch (e) { ctx.notify(e instanceof Error ? e.message : "Could not send."); }
    finally { setSending(false); }
  }
  async function patch(id: string, body: { like?: boolean; status?: FeedbackStatus }) {
    try { await sendJson("/api/feedback", { id, ...body }, "PATCH"); await load(); }
    catch (e) { ctx.notify(e instanceof Error ? e.message : "Could not update."); }
  }

  const all = data?.messages || [];
  const shown = filter === "all" ? all : all.filter(m => m.category === filter);
  const names = (data?.people || []).map(p => p.name);
  const open = all.filter(m => m.category === "bug" && m.status !== "done").length;
  const done = all.filter(m => m.status === "done").length;

  const onKey = (e: React.KeyboardEvent) => {
    if (matches.length) {
      if (e.key === "ArrowDown") { e.preventDefault(); setPick(i => (i + 1) % matches.length); return; }
      if (e.key === "ArrowUp") { e.preventDefault(); setPick(i => (i + matches.length - 1) % matches.length); return; }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); choose(matches[pick].name); return; }
      if (e.key === "Escape") { setDismissed(true); return; }
    }
    if (e.key === "Enter") { e.preventDefault(); send(); }
  };

  const card = (m: FeedbackMessage) => (
    <article className={`fb-msg ${m.status === "done" ? "is-done" : ""}`} key={m.id}>
      <div className="fb-avatar" aria-hidden="true">{m.userName.charAt(0).toUpperCase()}</div>
      <div className="fb-bubble">
        <div className="fb-meta">
          <strong>{m.userName}</strong><small>{prettyDateTime(m.createdAt)}</small>
          <span className="fb-chips"><span className={`fb-chip cat-${m.category}`}>{CATS.find(c => c.key === m.category)?.label}</span>
            {data?.canTriage
              ? <select className="fb-status" aria-label="Status" value={m.status} onChange={e => patch(m.id, { status: e.target.value as FeedbackStatus })}>{STATUSES.map(s => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</select>
              : <span className="fb-chip status">{STATUS_LABEL[m.status]}</span>}
          </span>
        </div>
        <p className="fb-text">{parts(m.body, m.mentions.map(x => x.name)).map((p, i) => p.tag ? <span className="fb-tag" key={i}>{p.t}</span> : <span key={i}>{p.t}</span>)}</p>
        <div className="fb-foot">
          <button className={`fb-like ${m.liked ? "on" : ""}`} aria-pressed={m.liked} onClick={() => patch(m.id, { like: true })}><ThumbsUp size={13} /> {m.likes}</button>
          {m.mentions.length > 0 && <small>Notified: {m.mentions.map(x => x.name).join(", ")}</small>}
        </div>
      </div>
    </article>
  );

  return (
    <div className="page-stack">
      <PageIntro eyebrow="Help shape NEXORA" tone="lime" title="Product Feedback" text="Tell us what works, what breaks and what you wish NEXORA could do. Tag a teammate with @ and they get a notification." />
      {error && <div className="alert" role="alert"><span>{error}</span><button onClick={load}>Retry</button></div>}
      <div className="fb-layout">
        <section className="panel fb-panel" aria-label="Feedback thread">
          <div className="fb-filters" role="group" aria-label="Filter feedback">
            {([{ key: "all", label: "All" }, ...CATS.map(c => ({ key: c.key, label: c.label + "s" }))] as { key: "all" | FeedbackCategory; label: string }[]).map(f =>
              <button key={f.key} className={filter === f.key ? "on" : ""} aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>{f.label}</button>)}
            <span className="fb-count">{all.length} message{all.length === 1 ? "" : "s"} · {open} bug{open === 1 ? "" : "s"} open · {done} done</span>
          </div>
          <div className="fb-thread">
            {!data ? <p className="muted-note">Loading…</p>
              : shown.length ? [...shown].reverse().map(card)
              : <Empty icon={<MessageSquarePlus size={21} />} text="No feedback here yet. Be the first to share an idea or report a problem." />}
          </div>
          <div className="fb-composer">
            {matches.length > 0 && (
              <div className="fb-picker" role="listbox" aria-label="Tag a teammate">
                {matches.map((p, i) => (
                  <button key={p.id} role="option" aria-selected={i === pick} className={i === pick ? "on" : ""} onMouseDown={e => e.preventDefault()} onClick={() => choose(p.name)}>
                    <span className="fb-avatar sm" aria-hidden="true">{p.name.charAt(0).toUpperCase()}</span><span><strong>{p.name}</strong><small>{p.role}</small></span>
                  </button>
                ))}
              </div>
            )}
            <div className="fb-cats" role="group" aria-label="Type of feedback"><b>This is a</b>
              {CATS.map(c => <button key={c.key} className={`${cat === c.key ? "on" : ""} cat-${c.key}`} aria-pressed={cat === c.key} onClick={() => setCat(c.key)}>{c.label}</button>)}
            </div>
            <div className="fb-send">
              <label htmlFor="fb-draft" className="sr-only">Your feedback</label>
              <input id="fb-draft" ref={inputRef} className="form-input" value={draft} maxLength={2000} autoComplete="off" onChange={e => onChange(e.target.value)} onKeyDown={onKey} placeholder="Write your feedback. Type @ to tag someone" />
              <button className="primary-btn" disabled={draft.trim().length < 2 || sending} onClick={send}><Send size={16} /> {sending ? "Sending…" : "Send feedback"}</button>
            </div>
          </div>
        </section>
        <aside className="fb-side">
          <div className="panel"><h3>Who can be tagged</h3>
            {(data?.people || []).map(p => <div className="fb-person" key={p.id}><span className="fb-avatar sm" aria-hidden="true">{p.name.charAt(0).toUpperCase()}</span><span><strong>{p.name}</strong><small>{p.role}</small></span></div>)}
            <p className="muted-note">Everyone in this workspace can post. Admins can mark a message Planned or Done, and the author is notified.</p>
          </div>
        </aside>
      </div>
    </div>
  );
}
