import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import db, { parseJsonArray } from "@/lib/server/db";
import { friendlyAiError } from "@/lib/server/ai";
import { runAgent } from "@/lib/server/agent-runner";
import { guarded } from "@/lib/server/workspace";
import { IngestError } from "@/lib/server/ingest";
import { readAttachments, type Extras } from "@/lib/server/attachments";
import { HttpError, jsonError, readJson } from "@/lib/server/http";

export const runtime = "nodejs";
export const maxDuration = 60; // seconds; applies to online hosting
export const dynamic = "force-dynamic";

const runSchema = z.object({
  agentId: z.string({ required_error: "Choose an agent." }).trim().min(1, "Choose an agent."),
  task: z.string({ required_error: "Enter a task." }).trim().min(1, "Enter a task for the agent.").max(12000, "Task is too long (12,000 characters max).")
});

/** Runs an agent and records the run with its trace. The work happens in lib/server/agent-runner.ts. */
export const POST = guarded("run", async (request: NextRequest, ctx) => {
  let input: z.infer<typeof runSchema>;
  let files: File[] = [];
  if ((request.headers.get("content-type") || "").includes("multipart/form-data")) {
    let form: FormData;
    try { form = await request.formData(); } catch { return jsonError("Could not read the attached files. Try again with smaller files."); }
    const checked = runSchema.safeParse({ agentId: String(form.get("agentId") ?? ""), task: String(form.get("task") ?? "") });
    if (!checked.success) return jsonError(checked.error.issues[0]?.message || "Enter a task for the agent.");
    input = checked.data;
    files = form.getAll("files").filter((f): f is File => typeof f !== "string" && "name" in f);
  } else {
    const parsed = await readJson(request, runSchema);
    if (!parsed.ok) return parsed.response;
    input = parsed.data;
  }
  let extras: Extras | undefined;
  try { if (files.length) extras = await readAttachments(files); } catch (e) {
    return jsonError(e instanceof IngestError ? e.message : "Could not read the attached files.");
  }
  try {
    return NextResponse.json(await runAgent(ctx, input.agentId, input.task, { extras, attachedNames: files.map(f => f.name) }));
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.message, error.status);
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
    "SELECT id, task, output, status, sources, trace, created_at as createdAt FROM agent_runs WHERE agent_id = ? AND workspace_id = ? ORDER BY created_at DESC LIMIT 20"
  ).all(agentId, workspaceId)) as { sources: string; trace: string }[];
  return NextResponse.json(rows.map(r => ({ ...r, sources: parseJsonArray(r.sources), trace: (() => { try { return JSON.parse(r.trace || "{}"); } catch { return {}; } })() })));
});
