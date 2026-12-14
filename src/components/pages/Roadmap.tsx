"use client";

import { Check, Circle, Clock, ShieldCheck } from "lucide-react";
import { PageIntro } from "@/components/ui";

type Item = { text: string; state: "done" | "prototype" | "next"; from?: string };
type Phase = { n: number; title: string; status: string; tone: "done" | "prototype" | "next"; text: string; items: Item[] };
const N = (text: string, from?: string): Item => ({ text, state: "next", from });
const D = (text: string): Item => ({ text, state: "done" });

const PHASES: Phase[] = [
  { n: 1, title: "Functional MVP", status: "Done", tone: "done", text: "Core application, AI assistant, document intelligence, agent studio and workflow lab.",
    items: [
      D("Grounded AI chat with sources, file attachments and image understanding"), D("PDF / Word / text / CSV / JSON ingestion"),
      D("Agents with run history"), D("Basic workflow templates and run history"), D("Basic usage dashboard: questions, agent, team and workflow runs and uploads over 7 or 30 days"), D("Server-side keys, input validation, same-origin guard")] },
  { n: 2, title: "Intelligent enterprise search and knowledge", status: "Prototype", tone: "prototype", text: "Semantic retrieval, embeddings, document permissions and trustworthy knowledge.",
    items: [
      D("Hybrid keyword (BM25) + meaning (embeddings) ranking"), D("OpenAI embeddings when a key is set; built-in offline embeddings otherwise"), D("Permission-aware search (document access levels)"),
      N("Vector database (pgvector) for large collections", "Elastic"), D("Search insights for admins: most-asked questions and questions your documents cannot answer"), D("Relevance tuning: thumbs up/down on answers moves well-rated documents up and poorly rated ones down"), N("Trained embeddings and personalization", "Coveo, Elastic"),
      D("Verified knowledge: owners, review dates, “verified” badge and a review-due warning"),
      D("Excel (.xlsx) files in the Knowledge hub and chat attachments"), D("Document folders: put files in folders, filter and move them"), D("Audio (MP3, WAV) attachments in chat: the AI listens to them"), D("Audio recordings (MP3, WAV) in the Knowledge hub: transcribed, summarized and searchable"), N("Video understanding", "Gemini Enterprise"),
      D("Longer-term memory: personal notes the assistant keeps across chats (\"remember that...\")")] },
  { n: 3, title: "Agentic AI ecosystem", status: "Prototype", tone: "prototype", text: "Multi-agent orchestration with human approval, model freedom and governed content.",
    items: [
      D("Team lead plans, agents hand work to each other, one combined answer"), D("Proposed actions land in an approval inbox"),
      D("Agents calling safe read-only tools while they think (search, calculator, date, company memory), shown in the run trace"), N("Parallel agents and long-running background jobs"),
      D("Department agent packs: HR, Sales, Marketing, Finance, Legal, Customer Support, IT Helpdesk, Procurement (one-click install)"),
      D("Model picker: an admin chooses the workspace model; automatic backup when busy"), D("Smart routing: short simple questions use the faster model, bigger work keeps the workspace model"), N("Claude and open-source models", "Product guide, Onyx"),
      D("Agent tracing, saved test cases and performance monitoring"),
      D("Brand voice and content rules that every answer follows"), D("Approved templates and content guardrails such as blocked terms")] },
  { n: 4, title: "Enterprise integrations and automation", status: "Prototype", tone: "prototype", text: "Connect business applications, keep their knowledge in sync and automate real work.",
    items: [
      D("Slack, Jira, Google Workspace, Microsoft 365, Salesforce, SAP: sandbox drivers with sample data"), D("Sync into knowledge with per-item access levels"),
      N("Live OAuth connections with admin consent and encrypted tokens"), N("Scheduled background sync and webhooks"),
      D("Search everywhere: one search box across emails, meetings, chat, tickets, CRM records and files, filtered by type (connected tools use sample data)"),
      N("Office productivity: Word, Excel, Outlook and Teams integration", "Microsoft Copilot"),
      N("Confluence and code-repository knowledge for project and engineering teams", "Atlassian Rovo"),
      D("Website chat box: paste one line into your site; it answers only from documents you mark public, with an hourly cap"),
      N("Chat channels: Slack, Teams and WhatsApp bots, voice", "Kore.ai"),
      D("Employee service desk: tickets with instant suggested answers from company knowledge, plus a request catalogue with forms per request type"),
      N("Autonomous sales and customer-service agents on live CRM, with approvals", "Salesforce Agentforce"),
      D("Advanced workflow builder: if/then conditions with branching, retries when the AI is busy, saved versions you can restore, a step-by-step trace of every run, role-limited automations"),
      D("Daily workflow schedules: pick a workflow and an input and it runs by itself every day (needs the daily job switched on)"),
      D("Visual workflow canvas: drag step types onto a flow, drag steps to reorder, click a step to edit it (list view still available)"),
      D("Webhook triggers: a private link per workflow that starts a run when another tool calls it"),
      N("Triggers for events inside connected tools (need live connectors)", "Product guide, Dify, Zapier")] },
  { n: 5, title: "Commercial SaaS", status: "Partly built", tone: "prototype", text: "Multi-tenancy, enterprise administration, analytics and deployment.",
    items: [
      D("Sign-in, roles (viewer / editor / admin) and separate workspaces"), D("Audit log and team management"), D("Product Feedback: team chat with @tags, categories, statuses and a notification bell"), D("Invitation emails with a one-time set-password link (needs email settings)"),
      D("Password reset by admin-issued link"), D("Sign in with Google (turns on when the admin adds a Google client ID and secret); new Google users start as Viewer"), N("Single sign-on (SAML / OIDC) with your company identity provider"), D("Admin backup: download documents, agents, automations, schedules, memory, tickets and settings in one file"), D("Install NEXORA as an app on a computer or phone"), N("Encryption at rest, billing, monitoring"),
      D("Usage and cost analytics: tokens per feature, model and person, what the use would cost on a paid plan, workflow completion, agent performance"),
      D("Share agents and workflows: choose who can use them (everyone, editors, admins) and send a copy to another workspace"),
      D("Share a Knowledge hub folder as a copy to another workspace you belong to"),
      D("Agent lifecycle management and data-loss prevention controls"),
      N("Subscription tiers: Basic, Professional, Enterprise, with usage limits", "Product guide"),
      D("Self-hosting package (Docker): Dockerfile, compose file and guide (not yet tested on a live server)")] },
  { n: 6, title: "Differentiators", status: "Planned", tone: "next", text: "What would make NEXORA stand out from other enterprise AI platforms.",
    items: [
      D("Company Memory: facts every answer respects (projects, decisions and customers can be added as facts)"),
      D("Plain-English automation: describe a task, NEXORA drafts the workflow steps for you to review"),
      D("Process mining: completion, timing, slowest step and where automations stop"), N("Process automation (RPA-style robots)", "UiPath"),
      D("Industry agent packs: telecom and network operations, healthcare admin, retail, manufacturing, education"),
      N("Private or on-premise deployment with private AI models", "Ericsson, Onyx")] }
];

export default function Roadmap() {
  return (
    <div className="page-stack">
      <PageIntro eyebrow="Where NEXORA is going" tone="yellow" title="Product roadmap" text="From a working first version to a platform where a company connects its whole technology ecosystem and every employee can create and use AI agents. Items marked “not built yet” do not exist today." />
      <div className="roadmap">
        {PHASES.map(p => (
          <div className={`phase-card ${p.tone === "done" ? "current" : ""}`} key={p.n}>
            <div className="phase-num">{p.tone === "done" ? <Check size={16} /> : p.n}</div>
            <div className="phase-body">
              <div className="phase-head"><strong>Phase {p.n} — {p.title}</strong><span className={p.tone === "done" ? "status-implemented" : "status-waiting"}>{p.status}</span></div>
              <p>{p.text}</p>
              <ul>{p.items.map(i => <li key={i.text}>{i.state === "done" ? <Check size={12} /> : i.state === "prototype" ? <Clock size={12} /> : <Circle size={10} />} {i.text}{i.from && <small className="src-tag">{i.from}</small>}{i.state === "next" && <em className="next-tag">not built yet</em>}</li>)}</ul>
            </div>
          </div>
        ))}
      </div>
      <div className="warning-strip"><ShieldCheck size={17} /><span><strong>Honest status:</strong> every feature above marked with a tick works in this prototype, but connectors run on <strong>sample data</strong> (nothing reaches real Slack, Jira, Google, Microsoft, Salesforce or SAP accounts), offline search uses a built-in concept model rather than a trained one, and sign-in is local passwords only. Every item tagged “not built yet” is planned but does not exist today. Grey tags name the competitor or document that inspired the item.</span></div>
    </div>
  );
}
