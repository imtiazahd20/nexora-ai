import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { addFact, listFacts, MAX_FACTS, removeFact } from "@/lib/server/memory";
import { dlpGate } from "@/lib/server/guardrails";
import { getSettings } from "@/lib/server/settings";
import { audit, guarded } from "@/lib/server/workspace";
import { jsonError, readJson } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = guarded("read", async (_request: NextRequest, ctx) => NextResponse.json(await listFacts(ctx.workspaceId)));

export const POST = guarded("manage", async (request: NextRequest, ctx) => {
  const parsed = await readJson(request, z.object({ fact: z.string().trim().min(3, "Write a short fact, at least 3 characters.").max(300, "Keep each fact under 300 characters.") }));
  if (!parsed.ok) return parsed.response;
  await dlpGate(ctx, (await getSettings(ctx.workspaceId)).dlpMode, [parsed.data.fact], "this fact");
  const fact = await addFact(ctx.workspaceId, parsed.data.fact, ctx.userName);
  if (!fact) return jsonError(`Company memory holds up to ${MAX_FACTS} facts. Remove one first.`, 409);
  await audit(ctx, "memory.added", fact.fact.slice(0, 80));
  return NextResponse.json(fact, { status: 201 });
});

export const DELETE = guarded("manage", async (request: NextRequest, ctx) => {
  const id = request.nextUrl.searchParams.get("id");
  if (!id) return jsonError("Choose a fact to remove.");
  await removeFact(ctx.workspaceId, id);
  await audit(ctx, "memory.removed", id);
  return NextResponse.json({ success: true });
});
