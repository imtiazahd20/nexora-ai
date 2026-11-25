import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { allowedModels, config } from "@/lib/server/config";
import { getSettings, saveSettings } from "@/lib/server/settings";
import { audit, guarded } from "@/lib/server/workspace";
import { jsonError, readJson } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Workspace AI settings: which model to use and the brand voice every answer follows. */
export const GET = guarded("read", async (_request: NextRequest, ctx) => {
  const s = await getSettings(ctx.workspaceId);
  return NextResponse.json({ ...s, models: allowedModels(), defaultModel: config.ai.model });
});

export const PUT = guarded("manage", async (request: NextRequest, ctx) => {
  const parsed = await readJson(request, z.object({
    model: z.string().trim().max(120).optional().default(""),
    brandVoice: z.string().trim().max(1500, "Brand voice must be 1,500 characters or fewer.").optional().default("")
  }));
  if (!parsed.ok) return parsed.response;
  const { model, brandVoice } = parsed.data;
  if (model && !allowedModels().includes(model)) return jsonError("Choose one of the listed models.");
  await saveSettings(ctx.workspaceId, { model, brandVoice });
  await audit(ctx, "settings.updated", "AI settings", `Model: ${model || "default"}; brand voice ${brandVoice ? "set" : "empty"}`);
  return NextResponse.json({ success: true });
});
