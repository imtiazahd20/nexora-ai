import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createHook, listHooks, removeHook } from "@/lib/server/workflow-hooks";
import { audit, guarded } from "@/lib/server/workspace";
import { HttpError, jsonError, readJson } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = guarded("read", async (_request: NextRequest, ctx) => NextResponse.json({ hooks: await listHooks(ctx.workspaceId) }));

/** The secret address is returned ONCE, here. Only a hash is stored, so it cannot be shown again. */
export const POST = guarded("manage", async (request: NextRequest, ctx) => {
  const parsed = await readJson(request, z.object({ workflow: z.string().trim().min(1, "Choose a workflow.") }));
  if (!parsed.ok) return parsed.response;
  try {
    const made = await createHook(ctx, parsed.data.workflow);
    await audit(ctx, "workflow.webhook_created", made.workflowName);
    return NextResponse.json({ id: made.id, workflowName: made.workflowName, path: `/api/hooks/${made.token}` }, { status: 201 });
  } catch (e) {
    if (e instanceof HttpError) return jsonError(e.message, e.status);
    throw e;
  }
});

export const DELETE = guarded("manage", async (request: NextRequest, ctx) => {
  const id = request.nextUrl.searchParams.get("id");
  if (!id) return jsonError("Choose a webhook link.");
  try {
    const name = await removeHook(ctx, id);
    await audit(ctx, "workflow.webhook_removed", name);
    return NextResponse.json({ success: true });
  } catch (e) {
    if (e instanceof HttpError) return jsonError(e.message, e.status);
    throw e;
  }
});
