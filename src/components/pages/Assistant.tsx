"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUpRight, BrainCircuit, History, Loader2, MessageSquare, Plus, Send, ShieldCheck, Sparkles, Trash2 } from "lucide-react";
import { api, prettyDateTime, remove, streamChat } from "@/lib/client/api";
import type { ChatMessage, Conversation } from "@/lib/types";
import { CopyButton, Markdown, SourceList, Sticker } from "@/components/ui";
import type { AppContext } from "@/components/App";

const SUGGESTIONS = [
  "Summarize the documents in my knowledge hub",
  "What are the key risks in our company policies?",
  "Create a concise executive brief about our strategy",
  "What questions should I ask in a customer discovery call?"
];

export default function Assistant({ ctx, active }: { ctx: AppContext; active: boolean }) {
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
    setConversationId(""); setMessages([]); setQuery(""); setShowHistory(false); inputRef.current?.focus();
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
    const prompt = text.trim();
    if (!prompt || busy) return;
    setMessages(prev => [...prev, { role: "user", content: prompt }, { role: "assistant", content: "" }]);
    setQuery(""); setBusy(true);
    const patchLast = (fn: (m: ChatMessage) => ChatMessage) =>
      setMessages(prev => prev.map((m, i) => (i === prev.length - 1 ? fn(m) : m)));
    try {
      await streamChat({ prompt, conversationId: conversationId || undefined }, {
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
              <button onClick={() => openConversation(c.id)}><MessageSquare size={14} /><span><strong>{c.title}</strong><small>{prettyDateTime(c.updatedAt)}</small></span></button>
              <button className="icon-btn danger-hover" onClick={() => deleteConversation(c.id)} aria-label={`Delete conversation ${c.title}`}><Trash2 size={14} /></button>
            </div>
          )) : <p className="muted-note">Your conversations will appear here.</p>}
        </div>
      </aside>

      <div className="assistant-layout">
        <div className="assistant-heading">
          <div><Sticker tone="peach"><Sparkles size={13} /> Your enterprise AI</Sticker><h1>Ask NEXORA.</h1><p>Answers grounded in your workspace knowledge, with sources you can check.</p></div>
          <div className="assistant-tools">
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
                      <div className="message-foot"><SourceList sources={m.sources} /><CopyButton text={m.content} /></div>
                    )}
                    {m.error && <button className="text-btn" onClick={() => ctx.openSetupHelp()}>AI connection help</button>}
                  </div>
                </div>
              ))}
              <div ref={endRef} />
            </div>
          )}
          <div className="chat-composer">
            <label htmlFor="chat-input" className="sr-only">Message</label>
            <textarea id="chat-input" ref={inputRef} value={query} onChange={e => setQuery(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
              placeholder="Ask anything about your organization… (Enter to send, Shift+Enter for a new line)" rows={2} maxLength={12000} />
            <div className="composer-bottom">
              <span><Sparkles size={13} /> Grounded in workspace knowledge</span>
              <button className="send-btn" disabled={!query.trim() || busy} onClick={() => send()} aria-label="Send message">
                {busy ? <Loader2 className="spin" size={17} /> : <Send size={17} />}
              </button>
            </div>
          </div>
        </div>
        <div className="assistant-footnote"><ShieldCheck size={14} /> Files are stored and searched locally. Your question and the matching passages are sent to your configured AI provider to write the answer.</div>
      </div>
    </div>
  );
}
