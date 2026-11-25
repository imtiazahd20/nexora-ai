import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { guarded } from "@/lib/server/workspace";
import { readJson } from "@/lib/server/http";
import { listNotifications, markRead } from "@/lib/server/feedback";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = guarded("read", async (_request, ctx) => NextResponse.json(await listNotifications(ctx.workspaceId, ctx.userId)));

/** Marks some (ids) or all notifications as read. Only your own can be changed. */
export const POST = guarded("read", async (request: NextRequest, ctx) => {
  const parsed = await readJson(request, z.object({ ids: z.array(z.string().max(100)).max(100).optional() }));
  if (!parsed.ok) return parsed.response;
  await markRead(ctx.workspaceId, ctx.userId, parsed.data.ids);
  return NextResponse.json({ ok: true });
});
