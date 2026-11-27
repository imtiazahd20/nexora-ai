"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUpRight, BrainCircuit, History, Loader2, MessageSquare, Paperclip, Pencil, Plus, Send, ShieldCheck, Sparkles, ThumbsDown, ThumbsUp, Trash2, X } from "lucide-react";
import { api, formatBytes, prettyDateTime, remove, sendJson, streamChat } from "@/lib/client/api";
import type { ChatMessage, Conversation } from "@/lib/types";
import { CopyButton, InlineError, Markdown, Modal, ModalHead, SourceList, Sticker } from "@/components/ui";
import type { AppContext } from "@/components/App";

const SUGGESTIONS = [
  "Summarize the documents in my knowledge hub",
  "What are the key risks in our company policies?",
  "Create a concise executive brief about our strategy",
  "What questions should I ask in a customer discovery call?"
];

const ATTACH_EXTENSIONS = [".pdf", ".docx", ".xlsx", ".txt", ".md", ".markdown", ".csv", ".json", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".mp3", ".wav"];
const MAX_FILES = 4;
const MAX_TOTAL_BYTES = 4 * 1024 * 1024; // keeps the request under Vercel's 4.5 MB limit

export default function Assistant({ ctx, active }: { ctx: AppContext; active: boolean }) {
  const [showMemory, setShowMemory] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [renamingId, setRenamingId] = useState("");
  const [renameValue, setRenameValue] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversationId, setConversationId] = useState("");
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const loadConversations = useCallback(async () => {
    try { setConversations(await api<Conversation[]>("/api/chat")); } catch { /* shown elsewhere */ }
  }, []);
  useEffect(() => { if (active) { loadConversations(); inputRef.current?.focus(); } }, [active, loadConversations]);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [messages]);

  async function openConversation(id: string) {
    if (busy) return;
    try {
      const data = await api<{ id: string; messages: ChatMessage[] }>(`/api/chat?id=${encodeURIComponent(id)}`);
      setConversationId(data.id); setMessages(data.messages); setShowHistory(false);
    } catch (e) { ctx.notify(e instanceof Error ? e.message : "Could not open conversation."); }
  }

  function newChat() {
    if (busy) return;
    setConversationId(""); setMessages([]); setQuery(""); setFiles([]); setShowHistory(false); inputRef.current?.focus();
  }

  function addFiles(list: FileList | null) {
    if (!list?.length) return;
    const next = [...files];
    for (const file of Array.from(list)) {
      const ext = file.name.slice(file.name.lastIndexOf(".")).toLowerCase();
      if (!ATTACH_EXTENSIONS.includes(ext)) { ctx.notify(`"${file.name}" can't be attached. Use PDF, Word (.docx), Excel (.xlsx), CSV, TXT, Markdown, JSON or an image.`); continue; }
      if (next.length >= MAX_FILES) { ctx.notify(`You can attach up to ${MAX_FILES} files per message.`); break; }
      if (next.reduce((n, f) => n + f.size, file.size) > MAX_TOTAL_BYTES) { ctx.notify("Attached files can be 4 MB in total. Try a smaller file."); continue; }
      next.push(file);
    }
    setFiles(next);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function startRename(c: Conversation) { setRenamingId(c.id); setRenameValue(c.title); }
  async function saveRename() {
    const id = renamingId, title = renameValue.trim();
    if (!id) return;
    setRenamingId("");
    const current = conversations.find(c => c.id === id);
    if (!title || title === current?.title) return;
    try {
      await sendJson(`/api/chat?id=${encodeURIComponent(id)}`, { title }, "PATCH");
      setConversations(prev => prev.map(c => (c.id === id ? { ...c, title } : c)));
      ctx.notify("Conversation renamed.");
    } catch (e) { ctx.notify(e instanceof Error ? e.message : "Could not rename."); }
  }

  async function deleteConversation(id: string) {
    if (!confirm("Delete this conversation?")) return;
    try {
      await remove(`/api/chat?id=${encodeURIComponent(id)}`);
      if (id === conversationId) newChat();
      await loadConversations(); ctx.notify("Conversation deleted.");
    } catch (e) { ctx.notify(e instanceof Error ? e.message : "Could not delete."); }
  }

  async function send(text = query) {
    const attached = text === query ? files : [];
    const prompt = text.trim() || (attached.length ? "Please look at the attached file(s) and summarize them." : "");
    if (!prompt || busy) return;
    const note = attached.length ? `\n\nAttached: ${attached.map(f => f.name).join(", ")}` : "";
    setMessages(prev => [...prev, { role: "user", content: prompt + note }, { role: "assistant", content: "" }]);
    setQuery(""); setFiles([]); setBusy(true);
    const patchLast = (fn: (m: ChatMessage) => ChatMessage) =>
      setMessages(prev => prev.map((m, i) => (i === prev.length - 1 ? fn(m) : m)));
    try {
      await streamChat({ prompt, conversationId: conversationId || undefined, files: attached }, {
        onMeta: meta => { setConversationId(meta.conversationId); patchLast(m => ({ ...m, sources: meta.sources })); },
        onDelta: delta => patchLast(m => ({ ...m, content: m.content + delta }))
      });
      loadConversations(); ctx.refresh();
    } catch (e) {
      patchLast(m => ({ ...m, content: e instanceof Error ? e.message : "Something went wrong.", error: true, sources: [] }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="assistant-grid">
      <aside className={`panel history-panel ${showHistory ? "open" : ""}`} aria-label="Conversation history">
        <div className="panel-head"><div><h3>Conversations</h3><p>{conversations.length} saved</p></div>
          <button className="icon-btn" onClick={newChat} aria-label="New chat" title="New chat"><Plus size={17} /></button></div>
        <div className="history-list">
          {conversations.length ? conversations.map(c => (
            <div key={c.id} className={`history-item ${c.id === conversationId ? "active" : ""}`}>
              {renamingId === c.id ? (
                <form className="rename-form" onSubmit={e => { e.preventDefault(); saveRename(); }}>
                  <label htmlFor={`rename-${c.id}`} className="sr-only">Conversation name</label>
                  <input id={`rename-${c.id}`} autoFocus value={renameValue} maxLength={80} onChange={e => setRenameValue(e.target.value)}
                    onFocus={e => e.currentTarget.select()} onBlur={saveRename}
                    onKeyDown={e => { if (e.key === "Escape") { e.preventDefault(); setRenamingId(""); } }} />
                </form>
              ) : (
                <>
                  <button onClick={() => openConversation(c.id)}><MessageSquare size={14} /><span><strong>{c.title}</strong><small>{prettyDateTime(c.updatedAt)}</small></span></button>
                  <button className="icon-btn" onClick={() => startRename(c)} aria-label={`Rename conversation ${c.title}`} title="Rename"><Pencil size={14} /></button>
                </>
              )}
              <button className="icon-btn danger-hover" onClick={() => deleteConversation(c.id)} aria-label={`Delete conversation ${c.title}`}><Trash2 size={14} /></button>
            </div>
          )) : <p className="muted-note">Your conversations will appear here.</p>}
        </div>
      </aside>

      {showMemory && <MyMemory onClose={() => setShowMemory(false)} />}
      <div className="assistant-layout">
        <div className="assistant-heading">
          <div><Sticker tone="peach"><Sparkles size={13} /> Your enterprise AI</Sticker><h1>Ask NEXORA.</h1><p>Answers grounded in your workspace knowledge, with sources you can check.</p></div>
          <div className="assistant-tools">
            <button className="secondary-btn" onClick={() => setShowMemory(true)}><BrainCircuit size={15} /> My memory</button>
            <button className="secondary-btn history-toggle" onClick={() => setShowHistory(v => !v)}><History size={15} /> History</button>
            <button className="secondary-btn" onClick={newChat} disabled={busy}><Plus size={15} /> New chat</button>
          </div>
        </div>
        <div className="chat-panel">
          {messages.length === 0 ? (
            <div className="chat-welcome">
              <div className="assistant-avatar"><BrainCircuit size={27} /></div>
              <h2>What can I help you uncover?</h2>
              <p>{ctx.docs.length ? `I can search ${ctx.docs.length} document${ctx.docs.length === 1 ? "" : "s"} in your knowledge hub.` : "Tip: upload documents to the Knowledge hub so answers can cite them."}</p>
              <div className="prompt-grid">
                {SUGGESTIONS.map(p => <button key={p} onClick={() => send(p)} disabled={busy}>{p}<ArrowUpRight size={14} /></button>)}
              </div>
            </div>
          ) : (
            <div className="message-list" aria-live="polite">
              {messages.map((m, i) => (
                <div className={`message ${m.role} ${m.error ? "error" : ""}`} key={m.id || i}>
                  <div className="message-avatar">{m.role === "assistant" ? <BrainCircuit size={17} /> : "N"}</div>
                  <div className="message-body">
                    <div className="message-author">{m.role === "assistant" ? "NEXORA" : "You"}</div>
                    {m.role === "assistant" && !m.content && busy && i === messages.length - 1
                      ? <div className="typing"><i /><i /><i /> Searching your knowledge and thinking</div>
                      : m.role === "assistant" && !m.error ? <Markdown>{m.content}</Markdown> : <div className="message-text">{m.content}</div>}
                    {m.role === "assistant" && m.content && !m.error && !(busy && i === messages.length - 1) && (
                      <div className="message-foot"><SourceList sources={m.sources?.filter(s => m.content.includes(s.name))} /><CopyButton text={m.content} />{m.sources?.some(s => m.content.includes(s.name)) && <RateButtons sources={m.sources.filter(s => m.content.includes(s.name))} />}</div>
                    )}
                    {m.error && <button className="text-btn" onClick={() => ctx.openSetupHelp()}>AI connection help</button>}
                  </div>
                </div>
              ))}
              <div ref={endRef} />
            </div>
          )}
          <div className="chat-composer">
            {files.length > 0 && (
              <ul className="composer-files" aria-label="Attached files">
                {files.map((f, i) => (
                  <li key={`${f.name}-${i}`} className="file-chip">
                    <span title={f.name}>{f.name}</span><small>{formatBytes(f.size)}</small>
                    <button type="button" onClick={() => setFiles(prev => prev.filter((_, j) => j !== i))} aria-label={`Remove ${f.name}`}><X size={13} /></button>
                  </li>
                ))}
              </ul>
            )}
            <label htmlFor="chat-input" className="sr-only">Message</label>
            <textarea id="chat-input" ref={inputRef} value={query} onChange={e => setQuery(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
              placeholder="Ask anything about your organization… (Enter to send, Shift+Enter for a new line)" rows={2} maxLength={12000} />
            <div className="composer-bottom">
              <div className="composer-left">
                <input ref={fileInputRef} type="file" multiple hidden accept={`${ATTACH_EXTENSIONS.join(",")},image/*`} onChange={e => addFiles(e.target.files)} />
                <button type="button" className="icon-btn" onClick={() => fileInputRef.current?.click()} disabled={busy} aria-label="Attach files" title="Attach files (PDF, Word, CSV, text, images)"><Paperclip size={17} /></button>
                <span><Sparkles size={13} /> Grounded in workspace knowledge</span>
              </div>
              <button className="send-btn" disabled={(!query.trim() && !files.length) || busy} onClick={() => send()} aria-label="Send message">
                {busy ? <Loader2 className="spin" size={17} /> : <Send size={17} />}
              </button>
            </div>
          </div>
        </div>
        <div className="assistant-footnote"><ShieldCheck size={14} /> Your question, the matching passages and any files you attach are sent to your configured AI provider to write the answer. Attached files are used for that message only and are not saved.</div>
      </div>
    </div>
  );
}

/** The person's own notes. Tell the assistant "remember that ..." in chat, or add and remove notes here. */
function MyMemory({ onClose }: { onClose: () => void }) {
  const [facts, setFacts] = useState<{ id: string; fact: string }[] | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const load = useCallback(async () => { try { setFacts(await api("/api/me/memory")); } catch (e) { setError(e instanceof Error ? e.message : "Could not load your notes."); } }, []);
  useEffect(() => { load(); }, [load]);
  async function add() { setError(""); try { await sendJson("/api/me/memory", { fact: text }); setText(""); await load(); } catch (e) { setError(e instanceof Error ? e.message : "Could not add."); } }
  async function del(id: string) { try { await remove(`/api/me/memory?id=${encodeURIComponent(id)}`); await load(); } catch (e) { setError(e instanceof Error ? e.message : "Could not remove."); } }
  return (
    <Modal onClose={onClose} label="My memory">
      <ModalHead eyebrow="Only you can see this" icon={<BrainCircuit size={13} />} title="My memory" subtitle={'Notes the assistant keeps about you across chats. You can also type "remember that I prefer short answers" in a chat.'} onClose={onClose} />
      <InlineError message={error} onDismiss={() => setError("")} />
      <div style={{ display: "flex", gap: 8, margin: "8px 0" }}>
        <input className="form-input" aria-label="New note" maxLength={300} value={text} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && text.trim().length >= 3) add(); }} placeholder="e.g. I work in the finance team and prefer short answers." />
        <button className="primary-btn" disabled={text.trim().length < 3} onClick={add}>Add</button>
      </div>
      {!facts ? <p className="muted-note"><Loader2 size={14} className="spin" /> Loading…</p> : !facts.length ? <p className="muted-note">No notes yet.</p> : facts.map(f => (
        <div key={f.id} className="history-row" style={{ cursor: "default" }}><span>{f.fact}</span><button className="icon-btn danger-hover" onClick={() => del(f.id)} aria-label={`Remove: ${f.fact}`}><Trash2 size={15} /></button></div>))}
    </Modal>
  );
}

/** Thumbs up / down on an answer; teaches search which documents help. */
function RateButtons({ sources }: { sources: { id: string; name: string }[] }) {
  const [rating, setRating] = useState<0 | 1 | -1>(0);
  async function rate(value: 1 | -1) {
    const next = rating === value ? 0 : value;
    setRating(next);
    try { await sendJson("/api/chat/rate", { rating: next, documentIds: sources.map(s => s.id) }); } catch { setRating(rating); }
  }
  return (
    <span className="rate-btns">
      <button className={`icon-btn ${rating === 1 ? "active" : ""}`} onClick={() => rate(1)} aria-label="Helpful answer" aria-pressed={rating === 1} title="Helpful"><ThumbsUp size={14} /></button>
      <button className={`icon-btn ${rating === -1 ? "active" : ""}`} onClick={() => rate(-1)} aria-label="Not helpful" aria-pressed={rating === -1} title="Not helpful"><ThumbsDown size={14} /></button>
    </span>
  );
}
