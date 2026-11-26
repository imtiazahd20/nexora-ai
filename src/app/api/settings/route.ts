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
    brandVoice: z.string().trim().max(1500, "Brand voice must be 1,500 characters or fewer.").optional().default(""),
    blockedTerms: z.string().trim().max(2000, "Blocked terms must be 2,000 characters or fewer.").optional().default(""),
    dlpMode: z.enum(["off", "warn", "block"]).optional().default("off"),
    routing: z.enum(["off", "auto"]).optional().default("off"),
    approvedTemplates: z.string().trim().max(4000, "Approved templates must be 4,000 characters or fewer.").optional().default("")
  }));
  if (!parsed.ok) return parsed.response;
  const { model, brandVoice, blockedTerms, dlpMode, approvedTemplates, routing } = parsed.data;
  if (model && !allowedModels().includes(model)) return jsonError("Choose one of the listed models.");
  await saveSettings(ctx.workspaceId, { model, brandVoice, blockedTerms, dlpMode, approvedTemplates, routing });
  await audit(ctx, "settings.updated", "AI settings", `Model: ${model || "default"}; brand voice ${brandVoice ? "set" : "empty"}; blocked terms ${blockedTerms ? "set" : "none"}; data protection ${dlpMode}; smart routing ${routing}`);
  return NextResponse.json({ success: true });
});
