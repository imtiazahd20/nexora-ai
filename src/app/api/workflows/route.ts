import { NextRequest, NextResponse } from "next/server";
import { dlpGate } from "@/lib/server/guardrails";
import { getSettings } from "@/lib/server/settings";
import { z } from "zod";
import db, { parseJsonArray } from "@/lib/server/db";
import { friendlyAiError } from "@/lib/server/ai";
import { listTemplates, runWorkflow } from "@/lib/server/workflows";
import { audit, guarded } from "@/lib/server/workspace";
import { HttpError, jsonError, readJson } from "@/lib/server/http";

export const runtime = "nodejs";
export const maxDuration = 60; // seconds; applies to online hosting
export const dynamic = "force-dynamic";

const runSchema = z.object({
  workflow: z.string({ required_error: "Choose a workflow." }).trim().min(1, "Choose a workflow."),
  input: z.string({ required_error: "Provide input for the workflow." }).trim().min(1, "Provide input for the workflow.").max(20000, "Input is too long (20,000 characters max).")
});

export const GET = guarded("read", async (_request: NextRequest, ctx) => {
  const runs = ((await db.prepare(
    `SELECT id, workflow_key as workflowKey, workflow_name as workflowName, status, input, output, sources, steps, duration_ms as durationMs, created_at as createdAt
       FROM workflow_runs WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 30`
  ).all(ctx.workspaceId)) as Record<string, unknown>[]).map(r => ({ ...r, sources: parseJsonArray(r.sources), steps: parseJsonArray(r.steps) }));
  return NextResponse.json({ templates: (await listTemplates(ctx.workspaceId, ctx.role)), runs });
});

export const POST = guarded("run", async (request: NextRequest, ctx) => {
  const parsed = await readJson(request, runSchema);
  if (!parsed.ok) return parsed.response;
  try {
    await dlpGate(ctx, (await getSettings(ctx.workspaceId)).dlpMode, [parsed.data.input], "your input");
    const { failure, ...run } = await runWorkflow(ctx, parsed.data.workflow, parsed.data.input);
    (await audit(ctx, "workflow.run", run.workflowName, `${run.status}`));
    if (failure) {
      console.error("[workflows] run failed", failure);
      const f = friendlyAiError(failure);
      return NextResponse.json({ ...run, error: f.message }, { status: f.status });
    }
    return NextResponse.json(run);
  } catch (e) {
    if (e instanceof HttpError) return jsonError(e.message, e.status);
    throw e;
  }
});
