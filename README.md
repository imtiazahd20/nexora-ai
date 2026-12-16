# NEXORA AI

**Your company's brain: an AI workspace that answers from your own documents, runs AI agent teams and automates workflows with human approval.**

### [▶ Try the live demo](https://nexora-ai-one-rho.vercel.app)

![NEXORA AI overview](docs/screenshots/nexora-overview.jpg)

**Why it matters:** most company AI pilots stall on trust: who can see what, where answers come from, and who approves actions. NEXORA shows how to answer that: answers with citations, per-document access levels, separate workspaces, an audit log, and an approval step before any action in a connected tool.

**How it was built:** by [Imtiaz Ahmed](https://github.com/imtiazahd20), a B2B sales and go-to-market professional, by pair-programming with Claude (AI). I set the product direction and priorities; Claude and I wrote, reviewed and tested the code together, with automated tests for permissions, workspace isolation, connectors, approvals and secret handling.

---

An enterprise AI workspace MVP built with Next.js, TypeScript, SQLite (local) or Postgres/Supabase (online) and the OpenAI API.

> **Not technical?** Open **[START-HERE.md](START-HERE.md)** — it walks you through launching NEXORA with a double-click.

## What works (v1.0)

- **Sign-in, roles & workspaces** — first run creates the admin; Viewer / Editor / Admin roles are enforced on the server; people can belong to separate workspaces whose data never mixes; audit log of who did what.
- **AI assistant** — streaming answers grounded in documents the signed-in person may open, with citations, memory and per-user history.
- **Knowledge hub** — upload PDF, Word, TXT, Markdown, CSV, JSON; per-document access level; **hybrid search** (exact words + meaning, OpenAI embeddings when a key is set, built-in offline model otherwise) and a Test search that shows how each result matched.
- **Integrations** — Slack, Jira, Google Workspace, Microsoft 365, Salesforce, SAP as **sandbox** connectors on sample data: connect, sync into knowledge (with access levels), and request actions. Nothing reaches real accounts.
- **Agent studio & Agent teams** — create agents; give a goal to a team: a planner assigns specialist agents, they collaborate, and one answer comes back with proposed actions.
- **Workflow lab** — built-in automations plus a visual builder (search, AI, human review, connector action); runs pause for approval and resume; full step monitor and history.
- **Approvals** — every action in a connected tool waits for an admin; decisions are recorded.
- **Governance & Roadmap** — controls, team management, audit log, honest status.

## Run locally

Requirements: Node.js 20.9+ and an OpenAI API key.

```bash
npm install
npm run setup      # creates .env.local from .env.example
# edit .env.local and set OPENAI_API_KEY
npm run dev        # http://localhost:3000 (bound to this computer only)
```

On a Mac you can instead double-click **Start NEXORA.command**.

| Command | What it does |
|---|---|
| `npm run dev` | Development server |
| `npm run build` / `npm start` | Production build / server |
| `npm run typecheck` | TypeScript checks |
| `npm test` | Tests (search, ingestion, permissions, isolation, connectors, approvals, secrets) |
| `npm run check` | All of the above |

## Architecture

```
src/
  app/                    Next.js pages and API routes (validation via zod on every input)
    api/chat              streaming chat (NDJSON), history, delete
    api/documents         upload → extract → chunk → index; preview; delete (also removes file)
    api/search            retrieval preview for "Test search"
    api/agents, agents/run   CRUD + runs with history
    api/workflows         templates, runs with recorded steps
    api/stats, health, integrations
  middleware.ts           same-origin guard for state-changing API calls
  components/             App shell + one file per screen + shared UI
  lib/types.ts            types shared by UI and API (no secrets)
  lib/client/api.ts       browser helpers — only call NEXORA's own API
  lib/server/             server-only modules ("server-only" import enforced)
    config.ts             env/config; aiStatus() is the only AI info sent to the browser
    workspace.ts          request context (workspaceId/user) — the single seam for auth & tenancy
    db.ts                 database adapter (local SQLite or Postgres via DATABASE_URL) + additive migrations; every table has workspace_id
    ai.ts                 ChatModel provider interface (OpenAI today), grounded prompt builder, friendly errors
    ingest.ts             upload validation + text extraction (unpdf, mammoth)
    retrieval/            chunking + BM25 ranking behind a Retriever interface
    workflows.ts          step-recording workflow engine + templates
    connectors/           connector registry + ConnectorDriver interface
tests/                    vitest
```

### Extension points for the roadmap

| Roadmap item | Where it plugs in |
|---|---|
| Semantic search (Phase 2) | Implement `Retriever` with embeddings + pgvector in `lib/server/retrieval/` |
| Document permissions | Filter chunks by ACL inside `Retriever.search` |
| Tool calling / multi-agent (Phase 3) | `api/agents/run` + `ChatModel`; add step types in `workflows.ts` |
| Human approvals | New workflow step type that pauses and resumes a run |
| Microsoft 365, Google, Slack, Salesforce, Jira, SAP (Phase 4) | `ConnectorDriver` in `lib/server/connectors/` → sync into ingestion |
| SSO, RBAC, tenant isolation (Phase 5) | `getRequestContext()` in `lib/server/workspace.ts` (all queries already filter by `workspace_id`) |
| Other model providers | Implement `ChatModel` in `lib/server/ai.ts` |

## Security

- The API key is read only in `lib/server/config.ts` (a `server-only` module) and never returned by any route; a test enforces this.
- Uploaded text is passed to the model as untrusted reference material; the system prompt forbids following embedded instructions.
- Inputs validated with size limits; uploads limited to 12 MB and an allow-list of types.
- Cross-site requests that change data are blocked; security headers set; servers bind to 127.0.0.1.

### Current limitations (important)

This is a prototype, not a production-certified platform. It has local-password sign-in, three roles and separate workspaces, but no SSO, no encryption at rest, no malware scanning, no password reset, and the sign-in rate limit is per server instance. Connectors use sample data (no live accounts yet). Search compares every passage in memory (fine for hundreds of documents; move to pgvector for scale). Agent runs happen inside the request (60 s limit online). When hosted online, original upload files are not kept, only their extracted text.

## Running online (Vercel + Supabase)

1. Create a Supabase project and copy its **Transaction pooler** connection string.
2. In Vercel, import this repository and set these environment variables: `DATABASE_URL` (the string above), `NEXORA_SETUP_CODE` (a long secret phrase; whoever knows it can create the first admin), and `OPENAI_API_KEY`.
3. Deploy, open the site, and create the admin account with the setup code.

NEXORA creates its own tables on first start. Locally, leave `DATABASE_URL` empty and it uses a SQLite file. Run the tests on Postgres too with `NEXORA_TEST_DB=pglite npm test`.
