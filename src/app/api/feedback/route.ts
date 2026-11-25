import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { audit, guarded } from "@/lib/server/workspace";
import { jsonError, readJson } from "@/lib/server/http";
import { CATEGORIES, STATUSES, createFeedback, createReply, listFeedback, listPeople, setStatus, toggleLike } from "@/lib/server/feedback";
import { can } from "@/lib/permissions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = guarded("read", async (_request, ctx) => {
  const [messages, people] = await Promise.all([listFeedback(ctx.workspaceId, ctx.userId), listPeople(ctx.workspaceId)]);
  return NextResponse.json({ messages, people, canTriage: can(ctx.role, "manage") });
});

export const POST = guarded("read", async (request: NextRequest, ctx) => {
  const parsed = await readJson(request, z.object({
    body: z.string().trim().min(2, "Write a little more so we understand your feedback.").max(2000, "Please keep feedback under 2000 characters."),
    category: z.enum(CATEGORIES).default("idea"),
    replyTo: z.string().trim().min(1).max(100).optional()
  }));
  if (!parsed.ok) return parsed.response;
  if (parsed.data.replyTo) {
    const r = await createReply({ ...ctx, feedbackId: parsed.data.replyTo, body: parsed.data.body });
    if (!r) return jsonError("That message was not found.", 404);
    await audit(ctx, "feedback.replied", parsed.data.replyTo, `tagged ${r.mentions.length}`);
    return NextResponse.json({ id: r.id, tagged: r.mentions.map(m => m.name) }, { status: 201 });
  }
  const { id, mentions } = await createFeedback({ ...ctx, ...parsed.data });
  await audit(ctx, "feedback.posted", id, `${parsed.data.category}; tagged ${mentions.length}`);
  return NextResponse.json({ id, tagged: mentions.map(m => m.name) }, { status: 201 });
});

/** Like / unlike (anyone), or change the status (admins only). */
export const PATCH = guarded("read", async (request: NextRequest, ctx) => {
  const parsed = await readJson(request, z.object({ id: z.string().trim().min(1).max(100), like: z.boolean().optional(), status: z.enum(STATUSES).optional() }));
  if (!parsed.ok) return parsed.response;
  const { id, like, status } = parsed.data;
  if (status) {
    if (!can(ctx.role, "manage")) return jsonError("Only admins can change the status.", 403);
    if (!(await setStatus(ctx.workspaceId, id, status))) return jsonError("That message was not found.", 404);
    await audit(ctx, "feedback.status", id, status);
  }
  if (like !== undefined && !(await toggleLike(ctx.workspaceId, id, ctx.userId))) return jsonError("That message was not found.", 404);
  return NextResponse.json({ ok: true });
});
