import { NextRequest, NextResponse } from "next/server";
import { dlpGate } from "@/lib/server/guardrails";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import db, { parseJsonArray } from "@/lib/server/db";
import { buildMessages, friendlyAiError, getModel } from "@/lib/server/ai";
import { retriever, uniqueSources } from "@/lib/server/retrieval";
import { audit, guarded } from "@/lib/server/workspace";
import { getSettings } from "@/lib/server/settings";
import { jsonError, readJson } from "@/lib/server/http";
import { canSeeDocument } from "@/lib/permissions";

export const runtime = "nodejs";
export const maxDuration = 60; // seconds; applies to online hosting
export const dynamic = "force-dynamic";

const runSchema = z.object({
  agentId: z.string({ required_error: "Choose an agent." }).trim().min(1, "Choose an agent."),
  task: z.string({ required_error: "Enter a task." }).trim().min(1, "Enter a task for the agent.").max(12000, "Task is too long (12,000 characters max).")
});

/**
 * Runs an agent: its saved instructions become the system prompt, and (if enabled) relevant
 * Knowledge Hub passages are attached. Runs are recorded so they can be reviewed later.
 * Phase 3: this is where tool calling, multi-agent hand-offs and approval gates will attach.
 */
export const POST = guarded("run", async (request: NextRequest, ctx) => {
  const { workspaceId } = ctx;
  const parsed = await readJson(request, runSchema);
  if (!parsed.ok) return parsed.response;
  const { agentId, task } = parsed.data;
  const agent = (await db.prepare("SELECT name, instructions, use_knowledge as useKnowledge, access, status FROM agents WHERE id = ? AND workspace_id = ?")
    .get(agentId, workspaceId)) as { name: string; instructions: string; useKnowledge: number; access: string; status: string } | undefined;
  if (!agent || !canSeeDocument(ctx.role, agent.access || "viewer")) return jsonError("Agent not found.", 404);
  if (agent.status === "retired") return jsonError("This agent has been retired. An editor can reactivate it in the Agent studio.", 409);

  await dlpGate(ctx, (await getSettings(workspaceId)).dlpMode, [task], "your task");
  const useKnowledge = Boolean(agent.useKnowledge);
  const context = useKnowledge ? await retriever.search({ workspaceId, role: ctx.role, query: task }) : [];
  const sources = uniqueSources(context);
  try {
    const settings = await getSettings(workspaceId);
    const model = getModel(settings.model, { workspaceId, userId: ctx.userId, feature: "agent" }, settings.terms);
    const output = await model.complete(buildMessages({
      system: `You are the "${agent.name}" agent in NEXORA. Follow this agent brief:\n${agent.instructions}\n\nFormat your answer in Markdown.`,
      prompt: task, context, useKnowledge, brandVoice: settings.brandVoice, templates: settings.approvedTemplates, blockedTerms: settings.terms
    }));
    const run = { id: randomUUID(), task, output, status: "completed", sources, createdAt: new Date().toISOString() };
    (await db.prepare("INSERT INTO agent_runs (id, agent_id, workspace_id, task, output, status, sources, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(run.id, agentId, workspaceId, task, output, run.status, JSON.stringify(sources), run.createdAt));
    (await audit(ctx, "agent.run", agent.name, task.slice(0, 120)));
    return NextResponse.json(run);
  } catch (error) {
    console.error("[agents/run] failed", error);
    const f = friendlyAiError(error);
    return jsonError(f.message, f.status);
  }
});

export const GET = guarded("read", async (request: NextRequest, ctx) => {
  const { workspaceId } = ctx;
  const agentId = request.nextUrl.searchParams.get("agentId");
  if (!agentId) return jsonError("Agent id is required.");
  const rows = (await db.prepare(
    "SELECT id, task, output, status, sources, created_at as createdAt FROM agent_runs WHERE agent_id = ? AND workspace_id = ? ORDER BY created_at DESC LIMIT 20"
  ).all(agentId, workspaceId)) as { sources: string }[];
  return NextResponse.json(rows.map(r => ({ ...r, sources: parseJsonArray(r.sources) })));
});
