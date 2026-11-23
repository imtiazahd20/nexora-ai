import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { listApprovals } from "@/lib/server/approvals-store";
import { decide } from "@/lib/server/approvals";
import { guarded } from "@/lib/server/workspace";
import { readJson } from "@/lib/server/http";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

export const GET = guarded("read", async (_request: NextRequest, ctx) => NextResponse.json((await listApprovals(ctx.workspaceId))));

export const POST = guarded("approve", async (request: NextRequest, ctx) => {
  const parsed = await readJson(request, z.object({
    id: z.string().min(1), decision: z.enum(["approve", "reject"]), note: z.string().trim().max(500).optional().default("")
  }));
  if (!parsed.ok) return parsed.response;
  return NextResponse.json(await decide(ctx, parsed.data.id, parsed.data.decision, parsed.data.note));
});
