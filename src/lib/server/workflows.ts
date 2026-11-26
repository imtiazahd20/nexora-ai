import { getSettings } from "@/lib/server/settings";
import "server-only";
import { randomUUID } from "node:crypto";
import db from "@/lib/server/db";
import { buildMessages, getModel } from "@/lib/server/ai";
import { retriever, uniqueSources, type Source } from "@/lib/server/retrieval";
import { createApproval } from "@/lib/server/approvals-store";
import { getDriver } from "@/lib/server/connectors";
import type { RankedPassage } from "@/lib/server/retrieval/lexical";
import { canSeeDocument, type Role } from "@/lib/permissions";
import { HttpError } from "@/lib/server/http";
import type { RunStatus, StepDef, WorkflowStep, WorkflowTemplate } from "@/lib/types";

/**
 * Workflow engine. A workflow is a list of steps run in order. Step types:
 *  - retrieve: search company knowledge          - ai: generate with the AI model
 *  - approval: pause until a human approves      - action: run a connector action (ALWAYS needs approval)
 * Every step's status, timing and detail is saved so a run can be monitored; runs that need a human
 * stop in "waiting_approval" and continue (or end) when an admin decides in the Approvals inbox.
 * Nothing runs against external systems without that approval, and sandbox connectors never reach real systems.
 */
type Builtin = WorkflowTemplate & { system?: string };

const retrieveStep: StepDef = { type: "retrieve", name: "Retrieve company knowledge" };
const aiStep = (instruction: string, name = "Generate result with AI"): StepDef => ({ type: "ai", name, instruction });

export const BUILTIN_TEMPLATES: Builtin[] = [
  { key: "research", name: "Research brief", icon: "search", builtin: true,
    description: "Turn a question into an executive-ready brief.",
    placeholder: "e.g. What do our documents say about the Nexora pilot and its risks?",
    steps: [retrieveStep, aiStep("Create a structured research brief in Markdown with these sections: Executive summary, Key findings, Risks, Recommendations, Open questions.")] },
  { key: "document", name: "Document Q&A", icon: "file", builtin: true,
    description: "Answer a question using company documents.",
    placeholder: "e.g. What is the hotel limit per night for business travel?",
    steps: [retrieveStep, aiStep("Answer the user's question using only the supplied company knowledge. Cite source filenames. If evidence is missing, say so plainly.")] },
  { key: "actions", name: "Action-item extractor", icon: "check", builtin: true,
    description: "Extract owners, actions and dates from notes.",
    placeholder: "Paste meeting notes, or e.g. Extract action items from the Q3 planning meeting",
    steps: [retrieveStep, aiStep("Extract action items. Return a Markdown table with columns: Action, Owner, Due date, Status. Write 'Not stated' when an owner or date is missing — never invent them. After the table, list any decisions and risks.")] },
  { key: "summary", name: "Executive summary", icon: "sparkles", builtin: true,
    description: "Condense documents or pasted text into a one-page summary.",
    placeholder: "e.g. Summarize our security handbook for new employees",
    steps: [retrieveStep, aiStep("Write a concise executive summary in Markdown: a 2-sentence overview, 3-6 key points as bullets, and 'What this means for you'.")] },
  { key: "risk-to-jira", name: "Escalate a risk to Jira", icon: "alert", builtin: true,
    description: "Find the facts on a risk, draft a Jira issue, and file it after an admin approves.",
    placeholder: "e.g. The onboarding budget is not approved and blocks pilot training",
    steps: [retrieveStep,
      aiStep("Write a Jira issue description in Markdown with three short parts: Context, Impact, Suggested next step. Under 150 words. Use only facts from the reference material and cite sources.", "Draft the Jira issue"),
      { type: "action", name: "Create Jira issue (needs approval)", connector: "jira", action: "create_issue", params: { project: "NEX", summary: "Risk: {{input}}", description: "{{last}}" } }] },
  { key: "slack-update", name: "Share an update in Slack", icon: "send", builtin: true,
    description: "Summarize a topic for the team and post it in Slack after an admin approves.",
    placeholder: "e.g. Where do we stand on the Nexora pilot?",
    steps: [retrieveStep,
      aiStep("Write a friendly Slack update under 120 words: one line headline, 3 short bullets, one 'needs attention' line. Use only the reference material.", "Draft the Slack message"),
      { type: "approval", name: "Review the draft", message: "Please review the drafted Slack update before it is posted." },
      { type: "action", name: "Post to Slack (needs approval)", connector: "slack", action: "post_message", params: { channel: "#nexora-pilot", message: "{{last}}" } }] }
];

type CustomRow = { id: string; name: string; description: string; steps: string };

/** "Who can use it": an automation set to editors or admins is hidden from, and cannot be run by, lower roles. */
export const canUse = (role: string, access: string | undefined) => canSeeDocument(role as Role, access || "viewer");

/** Pass `role` to hide automations that person may not use; leave it out to get everything (internal use). */
export async function listTemplates(workspaceId: string, role?: string): Promise<WorkflowTemplate[]> {
  const custom = ((await db.prepare("SELECT id, name, description, steps, version, access FROM automations WHERE workspace_id = ? ORDER BY created_at DESC").all(workspaceId)) as (CustomRow & { version: number; access: string })[])
    .map((r): WorkflowTemplate => ({ key: r.id, name: r.name, description: r.description || "Custom automation", icon: "zap", builtin: false, placeholder: "Describe the task or paste context for this automation…", steps: JSON.parse(r.steps), version: Number(r.version) || 1, access: (r.access || "viewer") as "viewer" }))
    .filter(t => !role || canUse(role, t.access));
  return [...BUILTIN_TEMPLATES.map(({ system: _s, ...t }) => t), ...custom];
}

export async function findTemplate(workspaceId: string, key: string) {
  return (await listTemplates(workspaceId)).find(t => t.key === key);
}

/** Evaluates a condition step against the person's input or the previous step's text. */
export function checkCondition(def: Extract<StepDef, { type: "condition" }>, state: { input: string; last: string }) {
  const text = (def.field === "input" ? state.input : state.last).toLowerCase();
  const value = (def.value || "").toLowerCase();
  switch (def.operator) {
    case "contains": return value ? text.includes(value) : true;
    case "not_contains": return value ? !text.includes(value) : true;
    case "is_empty": return !text.trim();
    default: return !!text.trim();
  }
}

export function render(template: string, vars: { input: string; last: string }) {
  return template.replace(/\{\{\s*input\s*\}\}/g, vars.input).replace(/\{\{\s*last\s*\}\}/g, vars.last)
    .replace(/\{\{\s*date\s*\}\}/g, new Date().toISOString().slice(0, 10));
}

type RunState = { input: string; last: string; passages: { documentId: string; documentName: string; text: string; score: number }[]; sources: Source[]; role: Role; userId: string };
export type RunContext = { workspaceId: string; role: Role; userId: string; userName: string };

type RunRow = { id: string; workspace_id: string; workflow_key: string; workflow_name: string; input: string; output: string; steps: string; state: string; created_at: string; status: string };

async function saveRun(id: string, patch: { status: string; output: string; steps: WorkflowStep[]; state: RunState; sources: Source[]; durationMs: number }) {
  (await db.prepare("UPDATE workflow_runs SET status = ?, output = ?, steps = ?, state = ?, sources = ?, duration_ms = ? WHERE id = ?")
    .run(patch.status, patch.output, JSON.stringify(patch.steps), JSON.stringify(patch.state), JSON.stringify(patch.sources), patch.durationMs, id));
}

/** Checks, before anything runs, that every connector the workflow needs is connected. */
export async function preflight(workspaceId: string, template: WorkflowTemplate) {
  for (const s of template.steps) {
    if (s.type !== "action") continue;
    if (!getDriver(s.connector)) throw new HttpError(`The ${s.connector} connector is not available.`, 409);
    const connected = (await db.prepare("SELECT 1 FROM connections WHERE workspace_id = ? AND connector_id = ? AND status = 'connected'").get(workspaceId, s.connector));
    if (!connected) throw new HttpError(`This workflow posts to ${s.connector}. Connect it first in Integrations (an admin can do this).`, 409);
  }
}

export async function runWorkflow(ctx: RunContext, key: string, input: string) {
  const template = (await findTemplate(ctx.workspaceId, key));
  if (!template) throw new HttpError("Unknown workflow.", 404);
  if (!canUse(ctx.role, template.access)) throw new HttpError("This automation is limited to a higher role.", 403);
  (await preflight(ctx.workspaceId, template));
  const id = randomUUID();
  const steps: WorkflowStep[] = template.steps.map(s => ({ name: s.name || defaultName(s), type: s.type, status: "pending", durationMs: 0 }));
  const state: RunState = { input, last: "", passages: [], sources: [], role: ctx.role, userId: ctx.userId };
  (await db.prepare(
    `INSERT INTO workflow_runs (id, workspace_id, workflow_key, workflow_name, status, input, output, sources, steps, state, created_by, created_at)
     VALUES (?, ?, ?, ?, 'running', ?, '', '[]', ?, ?, ?, ?)`
  ).run(id, ctx.workspaceId, template.key, template.name, input, JSON.stringify(steps), JSON.stringify(state), ctx.userId, new Date().toISOString()));
  return execute({ ctx, runId: id, template, steps, state, from: 0, startedAt: Date.now(), baseMs: 0 });
}

function defaultName(s: StepDef) {
  return s.type === "retrieve" ? "Retrieve company knowledge" : s.type === "ai" ? "Generate with AI" : s.type === "condition" ? "Check a condition" : s.type === "approval" ? "Human approval" : `Run ${s.connector} action`;
}

async function execute(a: { ctx: RunContext; runId: string; template: WorkflowTemplate; steps: WorkflowStep[]; state: RunState; from: number; startedAt: number; baseMs: number }) {
  const { ctx, runId, template, steps, state } = a;
  let status: RunStatus = "completed";
  let failure: unknown;
  const elapsed = () => a.baseMs + (Date.now() - a.startedAt);

  for (let i = a.from; i < template.steps.length; i++) {
    const def = template.steps[i];
    if (steps[i].status === "skipped") continue; // a condition earlier in the run decided to skip this step
    const t0 = Date.now();
    steps[i].status = "running";
    try {
      if (def.type === "retrieve") {
        const found = await retriever.search({ workspaceId: ctx.workspaceId, role: state.role, query: state.input, limit: 8 });
        state.passages = found.map(p => ({ documentId: p.documentId, documentName: p.documentName, text: p.text, score: p.score }));
        state.sources = uniqueSources(found);
        steps[i].detail = `${found.length} passage${found.length === 1 ? "" : "s"} from ${state.sources.length} source${state.sources.length === 1 ? "" : "s"}`;
        steps[i].output = state.sources.map(s => s.name).join(", ").slice(0, 400);
      } else if (def.type === "condition") {
        const ok = checkCondition(def, state);
        steps[i].detail = ok ? "Condition met: continuing" : def.otherwise === "stop" ? "Condition not met: the workflow stopped here" : `Condition not met: skipped the next ${Math.max(1, def.skip || 1)} step(s)`;
        if (!ok) {
          if (def.otherwise === "stop") { steps[i].status = "completed"; steps[i].durationMs = Date.now() - t0; for (let j = i + 1; j < steps.length; j++) steps[j].status = "skipped"; break; }
          for (let j = i + 1; j <= i + Math.max(1, def.skip || 1) && j < steps.length; j++) steps[j].status = "skipped";
        }
      } else if (def.type === "ai") {
        const settings = await getSettings(ctx.workspaceId);
        const model = getModel(settings.model, { workspaceId: ctx.workspaceId, userId: ctx.userId, feature: "workflow" }, settings.terms);
        const context = state.passages as unknown as RankedPassage[];
        const prompt = state.last ? `${state.input}\n\nOutput of the previous step:\n${state.last}` : state.input;
        const tries = 1 + Math.min(3, Math.max(0, def.retries || 0));
        for (let attempt = 1; ; attempt++) {
          try {
            state.last = await model.complete(buildMessages({ system: `You are NEXORA Workflow Lab. ${def.instruction}`, prompt, context, brandVoice: settings.brandVoice, templates: settings.approvedTemplates, blockedTerms: settings.terms }));
            steps[i].attempts = attempt;
            break;
          } catch (err) {
            if (attempt >= tries) throw err;
            await new Promise(r => setTimeout(r, 800 * attempt));
          }
        }
        steps[i].detail = `${state.last.length} characters written${(steps[i].attempts || 1) > 1 ? ` (succeeded on attempt ${steps[i].attempts})` : ""}`;
        steps[i].output = state.last.slice(0, 600);
      } else if (def.type === "approval") {
        const approval = (await createApproval({
          workspaceId: ctx.workspaceId, kind: "workflow_step", title: `${template.name}: ${def.name || "Review"}`,
          summary: render(def.message, state), payload: { runId, stepIndex: i, preview: state.last.slice(0, 4000) },
          sourceType: "workflow_run", sourceId: runId, requestedBy: ctx.userId
        }));
        steps[i].status = "waiting"; steps[i].detail = "Waiting for an admin in the Approvals inbox";
        steps[i].durationMs = Date.now() - t0;
        status = "waiting_approval";
        void approval;
        break;
      } else {
        const params = Object.fromEntries(Object.entries(def.params).map(([k, v]) => [k, render(v, state)]));
        (await createApproval({
          workspaceId: ctx.workspaceId, kind: "connector_action", title: `${template.name}: ${def.connector}.${def.action}`,
          summary: Object.values(params).filter(Boolean).join(" · ").slice(0, 240),
          payload: { connectorId: def.connector, actionId: def.action, params, runId, stepIndex: i },
          sourceType: "workflow_run", sourceId: runId, requestedBy: ctx.userId
        }));
        steps[i].status = "waiting"; steps[i].detail = `Waiting for an admin to approve the ${def.connector} action`;
        steps[i].durationMs = Date.now() - t0;
        status = "waiting_approval";
        break;
      }
      steps[i].status = "completed";
      steps[i].durationMs = Date.now() - t0;
    } catch (e) {
      steps[i].status = "failed"; steps[i].durationMs = Date.now() - t0;
      steps[i].detail = e instanceof Error ? e.message.slice(0, 200) : "Step failed";
      for (let j = i + 1; j < steps.length; j++) steps[j].status = "skipped";
      status = "failed"; failure = e;
      break;
    }
    (await saveRun(runId, { status: "running", output: state.last, steps, state, sources: state.sources, durationMs: elapsed() }));
  }
  (await saveRun(runId, { status, output: state.last, steps, state, sources: state.sources, durationMs: elapsed() }));
  const row = (await db.prepare("SELECT created_at as createdAt FROM workflow_runs WHERE id = ?").get(runId)) as { createdAt: string };
  return {
    id: runId, workflowKey: template.key, workflowName: template.name, status, input: state.input, output: state.last,
    sources: state.sources, steps, durationMs: elapsed(), createdAt: row.createdAt, failure
  };
}

/** Called after a human decides on a step that was waiting. Continues the run or ends it. */
export async function resumeRun(ctx: RunContext, runId: string, stepIndex: number, outcome: { approved: boolean; detail: string }) {
  const row = (await db.prepare("SELECT * FROM workflow_runs WHERE id = ? AND workspace_id = ?").get(runId, ctx.workspaceId)) as RunRow | undefined;
  if (!row || row.status !== "waiting_approval") return null;
  const template = (await findTemplate(ctx.workspaceId, row.workflow_key));
  if (!template) return null;
  const steps = JSON.parse(row.steps) as WorkflowStep[];
  const state = JSON.parse(row.state) as RunState;
  steps[stepIndex].detail = outcome.detail;
  if (!outcome.approved) {
    steps[stepIndex].status = "failed";
    for (let j = stepIndex + 1; j < steps.length; j++) steps[j].status = "skipped";
    (await saveRun(runId, { status: "rejected", output: state.last, steps, state, sources: state.sources, durationMs: ((await db.prepare("SELECT duration_ms as d FROM workflow_runs WHERE id = ?").get(runId)) as { d: number }).d || 0 }));
    return { status: "rejected" };
  }
  steps[stepIndex].status = "completed";
  const baseMs = ((await db.prepare("SELECT duration_ms as d FROM workflow_runs WHERE id = ?").get(runId)) as { d: number }).d || 0;
  const result = await execute({ ctx: { ...ctx, role: state.role, userId: state.userId }, runId, template, steps, state, from: stepIndex + 1, startedAt: Date.now(), baseMs });
  return { status: result.status };
}
