import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { addUserFact, listUserFacts, MAX_USER_FACTS, removeUserFact } from "@/lib/server/user-memory";
import { dlpGate } from "@/lib/server/guardrails";
import { getSettings } from "@/lib/server/settings";
import { guarded } from "@/lib/server/workspace";
import { jsonError, readJson } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Personal memory: only the signed-in person can see or change their own facts. */
export const GET = guarded("chat", async (_request: NextRequest, ctx) => NextResponse.json(await listUserFacts(ctx.workspaceId, ctx.userId)));

export const POST = guarded("chat", async (request: NextRequest, ctx) => {
  const parsed = await readJson(request, z.object({ fact: z.string().trim().min(3, "Write a short fact.").max(300, "Keep it under 300 characters.") }));
  if (!parsed.ok) return parsed.response;
  await dlpGate(ctx, (await getSettings(ctx.workspaceId)).dlpMode, [parsed.data.fact], "this note");
  const f = await addUserFact(ctx.workspaceId, ctx.userId, parsed.data.fact);
  if (!f) return jsonError(`You can keep up to ${MAX_USER_FACTS} notes. Remove one first.`, 409);
  return NextResponse.json(f, { status: 201 });
});

export const DELETE = guarded("chat", async (request: NextRequest, ctx) => {
  const id = request.nextUrl.searchParams.get("id");
  if (!id) return jsonError("Choose a note to remove.");
  await removeUserFact(ctx.workspaceId, ctx.userId, id);
  return NextResponse.json({ success: true });
});
