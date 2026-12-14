"use client";

import { useState } from "react";
import { Briefcase, CalendarDays, FileText, Loader2, Mail, MessageCircle, Search, Ticket } from "lucide-react";
import { api } from "@/lib/client/api";
import { KIND_LABEL, KINDS, type Kind } from "@/lib/everywhere-kinds";
import { Empty, InlineError, PageIntro } from "@/components/ui";

type Hit = { documentId: string; name: string; source: string; kind: Kind; score: number; via: string; snippet: string };
const ICON: Record<Kind, typeof Mail> = { email: Mail, meeting: CalendarDays, chat: MessageCircle, crm: Briefcase, ticket: Ticket, file: FileText };

/** One search box for emails, meetings, chat, tickets, CRM records and files. Connected tools use sample data for now. */
export default function Everywhere() {
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<Kind | "all">("all");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function run(nextKind: Kind | "all" = kind, text = q) {
    if (!text.trim() || busy) return;
    setBusy(true); setError("");
    try { setHits(await api<Hit[]>(`/api/search/everywhere?q=${encodeURIComponent(text.trim())}&kind=${nextKind}`)); }
    catch (err) { setError(err instanceof Error ? err.message : "Search failed."); }
    finally { setBusy(false); }
  }
  const counts = (hits || []).reduce<Record<string, number>>((m, h) => { m[h.kind] = (m[h.kind] || 0) + 1; return m; }, {});

  return (
    <div className="page-stack">
      <PageIntro eyebrow="Find anything" tone="blue" title="Search everywhere" text="One search across your emails, meetings, chat, tickets, CRM records and files. You only see what your role is allowed to open. Connect tools in Integrations first; they use sample data for now." />
      <form className="everywhere-bar" onSubmit={e => { e.preventDefault(); run(); }} role="search">
        <label className="sr-only" htmlFor="ev-q">Search everywhere</label>
        <input id="ev-q" className="form-input" value={q} maxLength={500} onChange={e => setQ(e.target.value)} placeholder="e.g. onboarding budget, Acme renewal, laptop encryption" />
        <button className="primary-btn" disabled={busy || !q.trim()}>{busy ? <Loader2 size={16} className="spin" /> : <Search size={16} />} Search</button>
      </form>
      <div className="everywhere-filters" role="group" aria-label="Filter by type">
        {(["all", ...KINDS] as const).map(k => (
          <button key={k} type="button" className={`chip-btn ${kind === k ? "active" : ""}`} aria-pressed={kind === k} onClick={() => { setKind(k); run(k); }}>
            {k === "all" ? "Everything" : KIND_LABEL[k]}{hits && k !== "all" && counts[k] ? ` (${counts[k]})` : ""}
          </button>
        ))}
      </div>
      <InlineError message={error} />
      {hits && hits.length === 0 && <Empty text="Nothing found. Try other words, or connect and sync more tools in Integrations." />}
      <ul className="everywhere-list">
        {(hits || []).map(h => { const Icon = ICON[h.kind]; return (
          <li key={h.documentId} className="everywhere-hit">
            <span className="everywhere-icon"><Icon size={16} /></span>
            <div><strong>{h.name}</strong><span className="src-tag">{KIND_LABEL[h.kind]}</span><p>{h.snippet}</p></div>
          </li>); })}
      </ul>
    </div>
  );
}
