import { NextRequest, NextResponse } from "next/server";
import { buildExport } from "@/lib/server/export";
import { audit, guarded } from "@/lib/server/workspace";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

/** Admin-only safety copy of the workspace (documents, agents, automations, schedules, memory, tickets, settings). */
export const GET = guarded("manage", async (_request: NextRequest, ctx) => {
  const data = await buildExport(ctx.workspaceId, ctx.userName);
  await audit(ctx, "workspace.exported", "Backup downloaded", `${(data.counts as Record<string, number>).documents} documents`);
  const stamp = new Date().toISOString().slice(0, 10);
  return new NextResponse(JSON.stringify(data, null, 2), {
    headers: { "Content-Type": "application/json", "Content-Disposition": `attachment; filename="nexora-backup-${stamp}.json"`, "Cache-Control": "no-store" }
  });
});
