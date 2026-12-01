import "server-only";
import { randomUUID } from "node:crypto";
import db from "@/lib/server/db";
import { buildMessages, getModel } from "@/lib/server/ai";
import { dlpGate } from "@/lib/server/guardrails";
import { retriever, uniqueSources } from "@/lib/server/retrieval";
import { getSettings, routeModel } from "@/lib/server/settings";
import { HttpError } from "@/lib/server/http";
import { canSeeDocument } from "@/lib/permissions";
import { audit } from "@/lib/server/workspace";
import { estimateTokens } from "@/lib/server/usage";
import type { Extras } from "@/lib/server/attachments";
import { runToolLoop, TOOL_PROTOCOL, type ToolStep } from "@/lib/server/agent-tools";

export type RunCtx = { workspaceId: string; userId: string; userName: string; role: string };
export type Trace = { ms: number; model: string; knowledge: boolean; passages: number; promptTokens: number; outputTokens: number; retrievalMs: number; modelMs: number; steps?: ToolStep[] };

/**
 * Runs one agent task and records it, with a trace (timings, passages used, rough token counts) so a run can be inspected later.
 * Shared by the Agent studio and by agent test cases.
 */
export async function runAgent(ctx: RunCtx, agentId: string, task: string, opts: { audit?: boolean; test?: boolean; extras?: Extras; attachedNames?: string[] } = {}) {
  const { workspaceId } = ctx;
  const agent = (await db.prepare("SELECT name, instructions, use_knowledge as useKnowledge, use_tools as useTools, access, status FROM agents WHERE id = ? AND workspace_id = ?")
    .get(agentId, workspaceId)) as { name: string; instructions: string; useKnowledge: number; useTools: number; access: string; status: string } | undefined;
  if (!agent || !canSeeDocument(ctx.role as never, (agent.access || "viewer") as never)) throw new HttpError("Agent not found.", 404);
  if (agent.status === "retired") throw new HttpError("This agent has been retired. An editor can reactivate it in the Agent studio.", 409);

  const settings = await getSettings(workspaceId);
  const extras = opts.extras;
  await dlpGate(ctx, settings.dlpMode, [task, ...(extras?.attachments.map(a => a.text) ?? [])], "your task or attached files");
  const started = Date.now();
  const useKnowledge = Boolean(agent.useKnowledge);
  const context = useKnowledge ? await retriever.search({ workspaceId, role: ctx.role as never, query: task }) : [];
  const retrievalMs = Date.now() - started;
  let sources = uniqueSources(context);

  const model = getModel(routeModel(settings, task, { heavy: Boolean(agent.useTools) || agent.instructions.length > 600 }), { workspaceId, userId: ctx.userId, feature: "agent" }, settings.terms);
  const build = (extra: string) => buildMessages({
    system: `You are the "${agent.name}" agent in NEXORA. Follow this agent brief:\n${agent.instructions}\n\nFormat your answer in Markdown.${extra}`,
    prompt: task, context, useKnowledge, attachments: extras?.attachments, images: extras?.images, audios: extras?.audios, brandVoice: settings.brandVoice, templates: settings.promptExtras, blockedTerms: settings.terms
  });
  const messages = build(agent.useTools ? TOOL_PROTOCOL : "");
  const modelStart = Date.now();
  let output: string;
  let steps: ToolStep[] | undefined;
  if (agent.useTools) {
    const r = await runToolLoop(model, messages, ctx, undefined, build(""));
    output = r.output; steps = r.steps;
    for (const s of r.sources) if (!sources.some(x => x.id === s.id)) sources = [...sources, s];
  } else output = await model.complete(messages);
  const trace: Trace = {
    ms: Date.now() - started, retrievalMs, modelMs: Date.now() - modelStart, model: settings.model || "default", knowledge: useKnowledge, passages: context.length,
    promptTokens: estimateTokens(messages.map(m => typeof m.content === "string" ? m.content : "").join("\n")), outputTokens: estimateTokens(output), ...(steps ? { steps } : {})
  };
  const shownTask = opts.attachedNames?.length ? `${task}\n\nAttached: ${opts.attachedNames.join(", ")}` : task;
  const run = { id: randomUUID(), task: shownTask, output, status: "completed", sources, trace, createdAt: new Date().toISOString() };
  await db.prepare("INSERT INTO agent_runs (id, agent_id, workspace_id, task, output, status, sources, trace, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(run.id, agentId, workspaceId, shownTask, output, run.status, JSON.stringify(sources), JSON.stringify(trace), run.createdAt);
  if (opts.audit !== false) await audit(ctx as never, opts.test ? "agent.test_run" : "agent.run", agent.name, task.slice(0, 120));
  return run;
}

/** A test passes when every expected phrase (one per line or comma separated) appears in the output, ignoring case. */
export function checkExpectations(output: string, expect: string) {
  const phrases = expect.split(/[\n,]/).map(s => s.trim().toLowerCase()).filter(Boolean);
  const text = output.toLowerCase();
  const missing = phrases.filter(p => !text.includes(p));
  return { pass: missing.length === 0, missing };
}
