import { NextRequest, NextResponse } from "next/server";
import { dlpGate } from "@/lib/server/guardrails";
import { getSettings } from "@/lib/server/settings";
import { z } from "zod";
import db, { parseJsonArray } from "@/lib/server/db";
import { friendlyAiError, getModel } from "@/lib/server/ai";
import { runTeam, type TeamEvent } from "@/lib/server/orchestrator";
import { audit, guarded } from "@/lib/server/workspace";
import { HttpError, jsonError, readJson } from "@/lib/server/http";

export const runtime = "nodejs";
export const maxDuration = 60; // seconds; applies to online hosting
export const dynamic = "force-dynamic";

export const GET = guarded("read", async (_request: NextRequest, ctx) => {
  const rows = (await db.prepare(
    "SELECT id, goal, status, plan, trace, output, sources, duration_ms as durationMs, created_at as createdAt FROM orchestration_runs WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 20"
  ).all(ctx.workspaceId)) as Record<string, unknown>[];
  return NextResponse.json(rows.map(r => ({ ...r, plan: parseJsonArray(r.plan), trace: parseJsonArray(r.trace), sources: parseJsonArray(r.sources) })));
});

/** Streams newline-delimited events while the team works: plan → step_start/step_done… → final (or error). */
export const POST = guarded("run", async (request: NextRequest, ctx) => {
  const parsed = await readJson(request, z.object({
    goal: z.string({ required_error: "Describe the goal for the team." }).trim().min(5, "Describe the goal for the team (a sentence or two).").max(4000),
    agentIds: z.array(z.string()).max(12).optional()
  }));
  if (!parsed.ok) return parsed.response;
  await dlpGate(ctx, (await getSettings(ctx.workspaceId)).dlpMode, [parsed.data.goal], "your goal");
  try { getModel(); } catch (e) { const f = friendlyAiError(e); return jsonError(f.message, f.status); }
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: object) => controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
      try {
        await runTeam(ctx, parsed.data.goal, (e: TeamEvent) => send(e), parsed.data.agentIds);
        (await audit(ctx, "team.run", parsed.data.goal.slice(0, 100)));
      } catch (error) {
        const teamRun = (error as { teamRun?: unknown }).teamRun;
        console.error("[teams] run failed", error);
        const message = error instanceof HttpError ? error.message : friendlyAiError(error).message;
        send({ type: "error", message, run: teamRun });
      } finally { controller.close(); }
    }
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" } });
});
