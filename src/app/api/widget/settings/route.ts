import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getWidget, listPublicDocs, saveWidget, setDocPublic } from "@/lib/server/widget";
import { audit, guarded } from "@/lib/server/workspace";
import { HttpError, jsonError, readJson } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = guarded("manage", async (_r: NextRequest, ctx) =>
  NextResponse.json({ widget: await getWidget(ctx.workspaceId), documents: (await listPublicDocs(ctx.workspaceId)).map(d => ({ id: d.id, name: d.name, isPublic: Boolean(d.isPublic), eligible: d.access === "viewer" })) }));

export const PUT = guarded("manage", async (request: NextRequest, ctx) => {
  const parsed = await readJson(request, z.union([
    z.object({ kind: z.literal("widget"), enabled: z.boolean(), title: z.string().max(60), welcome: z.string().max(200), newKey: z.boolean().optional() }),
    z.object({ kind: z.literal("document"), id: z.string().min(1), isPublic: z.boolean() })
  ]));
  if (!parsed.ok) return parsed.response;
  try {
    const d = parsed.data;
    if (d.kind === "widget") {
      await saveWidget(ctx.workspaceId, d);
      await audit(ctx, "widget.saved", d.enabled ? "Website chat on" : "Website chat off", d.newKey ? "New embed key" : "");
    } else {
      await setDocPublic(ctx.workspaceId, d.id, d.isPublic);
      await audit(ctx, d.isPublic ? "widget.doc_public" : "widget.doc_private", d.id);
    }
    return NextResponse.json({ success: true });
  } catch (e) { if (e instanceof HttpError) return jsonError(e.message, e.status); throw e; }
});
