import { NextRequest, NextResponse } from "next/server";
import { guarded } from "@/lib/server/workspace";
import { analytics } from "@/lib/server/usage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Admin-only: AI usage (tokens, estimated cost), agent performance and workflow completion. */
export const GET = guarded("manage", async (request: NextRequest, ctx) => {
  const days = Math.min(90, Math.max(1, Number(request.nextUrl.searchParams.get("days")) || 30));
  return NextResponse.json(await analytics(ctx.workspaceId, days));
});
