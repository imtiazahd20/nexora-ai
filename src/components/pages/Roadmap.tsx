"use client";

import { Check, Circle, Clock, ShieldCheck } from "lucide-react";
import { PageIntro } from "@/components/ui";

type Item = { text: string; state: "done" | "prototype" | "next" };
const PHASES: { n: number; title: string; status: string; tone: "done" | "prototype" | "next"; text: string; items: Item[] }[] = [
  { n: 1, title: "Functional MVP", status: "Done", tone: "done", text: "Core application, AI assistant, document intelligence, agent studio and workflow lab.",
    items: [
      { text: "Grounded AI chat with sources and memory", state: "done" }, { text: "PDF / Word / text ingestion", state: "done" },
      { text: "Agents with run history", state: "done" }, { text: "Server-side keys, input validation, same-origin guard", state: "done" }] },
  { n: 2, title: "Intelligent enterprise search", status: "Prototype", tone: "prototype", text: "Semantic retrieval, embeddings and document permissions.",
    items: [
      { text: "Hybrid keyword (BM25) + meaning (embeddings) ranking", state: "done" }, { text: "OpenAI embeddings when a key is set; built-in offline embeddings otherwise", state: "done" },
      { text: "Permission-aware search (document access levels)", state: "done" }, { text: "Vector database (pgvector) for large collections", state: "next" }, { text: "Longer-term conversation memory", state: "next" }] },
  { n: 3, title: "Agentic AI ecosystem", status: "Prototype", tone: "prototype", text: "Multi-agent orchestration with human approval.",
    items: [
      { text: "Team lead plans, agents hand work to each other, one combined answer", state: "done" }, { text: "Proposed actions land in an approval inbox", state: "done" },
      { text: "Agents calling tools directly while they think", state: "next" }, { text: "Parallel agents and long-running background jobs", state: "next" }] },
  { n: 4, title: "Enterprise integrations", status: "Prototype", tone: "prototype", text: "Connect business applications and keep their knowledge in sync.",
    items: [
      { text: "Slack, Jira, Google Workspace, Microsoft 365, Salesforce, SAP: sandbox drivers with sample data", state: "done" }, { text: "Sync into knowledge with per-item access levels", state: "done" },
      { text: "Live OAuth connections with admin consent and encrypted tokens", state: "next" }, { text: "Scheduled background sync and webhooks", state: "next" }] },
  { n: 5, title: "Commercial SaaS", status: "Partly built", tone: "prototype", text: "Multi-tenancy, enterprise administration and deployment.",
    items: [
      { text: "Sign-in, roles (viewer / editor / admin) and separate workspaces", state: "done" }, { text: "Audit log and team management", state: "done" },
      { text: "Single sign-on (SAML / OIDC) with your identity provider", state: "next" }, { text: "Encryption at rest, backups, billing, cloud deployment, monitoring", state: "next" }] }
];

export default function Roadmap() {
  return (
    <div className="page-stack">
      <PageIntro eyebrow="Where NEXORA is going" tone="yellow" title="Product roadmap" text="From a local prototype to a platform where a company connects its whole technology ecosystem and every employee can create and use AI agents." />
      <div className="roadmap">
        {PHASES.map(p => (
          <div className={`phase-card ${p.tone === "done" ? "current" : ""}`} key={p.n}>
            <div className="phase-num">{p.tone === "done" ? <Check size={16} /> : p.n}</div>
            <div className="phase-body">
              <div className="phase-head"><strong>Phase {p.n} — {p.title}</strong><span className={p.tone === "done" ? "status-implemented" : "status-waiting"}>{p.status}</span></div>
              <p>{p.text}</p>
              <ul>{p.items.map(i => <li key={i.text}>{i.state === "done" ? <Check size={12} /> : i.state === "prototype" ? <Clock size={12} /> : <Circle size={10} />} {i.text}{i.state === "next" && <em className="next-tag">next</em>}</li>)}</ul>
            </div>
          </div>
        ))}
      </div>
      <div className="warning-strip"><ShieldCheck size={17} /><span><strong>Honest status:</strong> every feature above marked with a tick works in this prototype, but connectors run on <strong>sample data</strong> (nothing reaches real Slack, Jira, Google, Microsoft, Salesforce or SAP accounts), offline search uses a built-in concept model rather than a trained one, and sign-in is local passwords only. Items marked “next” are not built.</span></div>
    </div>
  );
}
