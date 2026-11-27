import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { dlpGate } from "@/lib/server/guardrails";
import { getSettings } from "@/lib/server/settings";
import { addSchedule, listSchedules, removeSchedule } from "@/lib/server/workflow-schedules";
import { audit, guarded } from "@/lib/server/workspace";
import { HttpError, jsonError, readJson } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = guarded("read", async (_request: NextRequest, ctx) =>
  NextResponse.json({ schedules: await listSchedules(ctx.workspaceId), cronEnabled: Boolean(process.env.CRON_SECRET) }));

export const POST = guarded("run", async (request: NextRequest, ctx) => {
  const parsed = await readJson(request, z.object({ workflow: z.string().trim().min(1, "Choose a workflow."), input: z.string().trim().min(1, "Write the input the workflow should use each day.").max(5000, "Input is too long (5,000 characters max).") }));
  if (!parsed.ok) return parsed.response;
  try {
    await dlpGate(ctx, (await getSettings(ctx.workspaceId)).dlpMode, [parsed.data.input], "your input");
    const made = await addSchedule(ctx, parsed.data.workflow, parsed.data.input);
    await audit(ctx, "workflow.scheduled", made.workflowName, "Runs daily");
    return NextResponse.json(made, { status: 201 });
  } catch (e) {
    if (e instanceof HttpError) return jsonError(e.message, e.status);
    throw e;
  }
});

export const DELETE = guarded("run", async (request: NextRequest, ctx) => {
  const id = request.nextUrl.searchParams.get("id");
  if (!id) return jsonError("Choose a schedule.");
  try {
    const name = await removeSchedule(ctx, id);
    await audit(ctx, "workflow.unscheduled", name);
    return NextResponse.json({ success: true });
  } catch (e) {
    if (e instanceof HttpError) return jsonError(e.message, e.status);
    throw e;
  }
});
