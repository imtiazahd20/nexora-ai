import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { actionLog, connect, disconnect, listConnectors, sync } from "@/lib/server/connectors/service";
import { fieldsFor } from "@/lib/server/connectors/service";
import { createApproval } from "@/lib/server/approvals-store";
import { audit, guarded } from "@/lib/server/workspace";
import { jsonError, readJson } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = guarded("read", async (_request: NextRequest, ctx) => {
  return NextResponse.json({ connectors: (await listConnectors(ctx.workspaceId)), log: (await actionLog(ctx.workspaceId)) });
});

const bodySchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("connect"), connectorId: z.string().min(1) }),
  z.object({ op: z.literal("disconnect"), connectorId: z.string().min(1) }),
  z.object({ op: z.literal("sync"), connectorId: z.string().min(1) }),
  z.object({ op: z.literal("request_action"), connectorId: z.string().min(1), actionId: z.string().min(1), params: z.record(z.string().max(4000)) })
]);

/** Connect / disconnect / sync need an admin; asking for an action needs an editor and always goes through approval. */
export const POST = guarded("run", async (request: NextRequest, ctx) => {
  const parsed = await readJson(request, bodySchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  if (body.op === "request_action") {
    const spec = fieldsFor(body.connectorId, body.actionId);
    if (!spec) return jsonError("Unknown action.");
    const approval = (await createApproval({
      workspaceId: ctx.workspaceId, kind: "connector_action", title: `${spec.label} · ${body.connectorId}`,
      summary: Object.values(body.params).filter(Boolean).join(" · ").slice(0, 240),
      payload: { connectorId: body.connectorId, actionId: body.actionId, params: body.params },
      sourceType: "manual", sourceId: "", requestedBy: ctx.userId
    }));
    (await audit(ctx, "approval.requested", `${body.connectorId}.${body.actionId}`));
    return NextResponse.json({ approvalId: approval.id }, { status: 202 });
  }
  if (ctx.role !== "admin") return jsonError("Only a workspace admin can connect, sync or disconnect tools.", 403);
  if (body.op === "connect") { (await connect(ctx, body.connectorId)); return NextResponse.json({ success: true }); }
  if (body.op === "disconnect") { const removed = (await disconnect(ctx, body.connectorId)); return NextResponse.json({ success: true, removed }); }
  return NextResponse.json(await sync(ctx, body.connectorId));
});
