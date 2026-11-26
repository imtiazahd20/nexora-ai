import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { buildMessages, friendlyAiError, getModel } from "@/lib/server/ai";
import { DRAFT_PROMPT, parseDraft } from "@/lib/server/automation-draft";
import { dlpGate } from "@/lib/server/guardrails";
import { readJson, jsonError } from "@/lib/server/http";
import { getSettings } from "@/lib/server/settings";
import { guarded } from "@/lib/server/workspace";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const schema = z.object({ description: z.string().trim().min(10, "Describe what should happen in a sentence or two.").max(1500) });

/** Drafts steps from plain words. Nothing is saved: the person reviews and edits the steps first. */
export const POST = guarded("write", async (request: NextRequest, ctx) => {
  const parsed = await readJson(request, schema);
  if (!parsed.ok) return parsed.response;
  const settings = await getSettings(ctx.workspaceId);
  await dlpGate(ctx, settings.dlpMode, [parsed.data.description], "your description");
  try {
    const model = getModel(settings.model, { workspaceId: ctx.workspaceId, userId: ctx.userId, feature: "workflow" }, settings.terms);
    const reply = await model.complete(buildMessages({ system: DRAFT_PROMPT, prompt: parsed.data.description, context: [], useKnowledge: false }));
    const draft = parseDraft(reply);
    if ("error" in draft) return jsonError(draft.error, 422);
    return NextResponse.json(draft);
  } catch (error) {
    const f = friendlyAiError(error);
    return jsonError(f.message, f.status);
  }
});
