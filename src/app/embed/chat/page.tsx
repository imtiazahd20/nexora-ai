"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";

type Msg = { from: "bot" | "you"; text: string };

function Chat() {
  const key = useSearchParams().get("key") || "";
  const [cfg, setCfg] = useState<{ title: string; welcome: string } | null | undefined>(undefined);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetch(`/api/widget/chat?key=${encodeURIComponent(key)}`).then(r => r.ok ? r.json() : null)
      .then((c: { title: string; welcome: string } | null) => { setCfg(c); if (c) setMsgs([{ from: "bot", text: c.welcome }]); }).catch(() => setCfg(null));
  }, [key]);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [msgs]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const q = text.trim(); if (!q || busy) return;
    setText(""); setMsgs(m => [...m, { from: "you", text: q }]); setBusy(true);
    try {
      const r = await fetch("/api/widget/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key, message: q }) });
      const d = await r.json().catch(() => ({}));
      setMsgs(m => [...m, { from: "bot", text: r.ok ? String(d.answer) : String(d.error || "Sorry, something went wrong.") }]);
    } catch { setMsgs(m => [...m, { from: "bot", text: "Sorry, I couldn't connect. Please try again." }]); }
    finally { setBusy(false); }
  }

  if (cfg === undefined) return <p style={{ padding: 16 }}>Loading…</p>;
  if (cfg === null) return <p style={{ padding: 16 }}>This chat is not available right now.</p>;
  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100vh", fontFamily: "system-ui, sans-serif", color: "#17141f", background: "#fffdf8" }}>
      <header style={{ padding: "12px 16px", background: "#f9d34f", borderBottom: "2px solid #17141f", fontWeight: 800 }}>{cfg.title}</header>
      <div style={{ flex: 1, overflowY: "auto", padding: 12, display: "flex", flexDirection: "column", gap: 8 }} aria-live="polite">
        {msgs.map((m, i) => (
          <div key={i} style={{ alignSelf: m.from === "you" ? "flex-end" : "flex-start", maxWidth: "85%", padding: "8px 12px", borderRadius: 12, border: "2px solid #17141f", background: m.from === "you" ? "#dcd8ff" : "#fff", whiteSpace: "pre-wrap", fontSize: 14, lineHeight: 1.4 }}>{m.text}</div>
        ))}
        {busy && <div style={{ fontSize: 13, opacity: 0.7 }}>Typing…</div>}
        <div ref={end} />
      </div>
      <form onSubmit={send} style={{ display: "flex", gap: 8, padding: 10, borderTop: "2px solid #17141f" }}>
        <input aria-label="Your question" value={text} maxLength={500} onChange={e => setText(e.target.value)} placeholder="Type your question…" style={{ flex: 1, padding: "9px 12px", border: "2px solid #17141f", borderRadius: 10, font: "inherit", fontSize: 14 }} />
        <button disabled={busy || !text.trim()} style={{ padding: "9px 14px", border: "2px solid #17141f", borderRadius: 10, background: "#f9d34f", font: "inherit", fontWeight: 700, cursor: "pointer" }}>Send</button>
      </form>
    </div>
  );
}

export default function EmbedChat() { return <Suspense fallback={null}><Chat /></Suspense>; }
