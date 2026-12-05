import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { dlpGate } from "@/lib/server/guardrails";
import { jsonError, readJson } from "@/lib/server/http";
import { getSettings } from "@/lib/server/settings";
import { addReply, createTicket, listTickets, setTicketStatus, TICKET_CATEGORIES, TICKET_PRIORITIES, TICKET_STATUSES } from "@/lib/server/tickets";
import { suggestForTicket } from "@/lib/server/ticket-suggest";
import { audit, guarded } from "@/lib/server/workspace";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const GET = guarded("chat", async (_request: NextRequest, ctx) => NextResponse.json({ tickets: await listTickets(ctx) }));

export const POST = guarded("chat", async (request: NextRequest, ctx) => {
  const parsed = await readJson(request, z.discriminatedUnion("action", [
    z.object({ action: z.literal("create"), category: z.enum(TICKET_CATEGORIES), priority: z.enum(TICKET_PRIORITIES).default("normal"), subject: z.string().trim().min(3, "Add a short subject.").max(120), body: z.string().trim().min(5, "Describe what you need.").max(3000) }),
    z.object({ action: z.literal("reply"), id: z.string().min(1), body: z.string().trim().min(1, "Write a reply.").max(2000) }),
    z.object({ action: z.literal("status"), id: z.string().min(1), status: z.enum(TICKET_STATUSES) })
  ]));
  if (!parsed.ok) return parsed.response;
  const d = parsed.data;
  const settings = await getSettings(ctx.workspaceId);

  if (d.action === "create") {
    await dlpGate(ctx, settings.dlpMode, [d.subject, d.body], "your ticket");
    const id = await createTicket(ctx, d);
    await audit(ctx, "ticket.created", d.subject.slice(0, 80), d.category);
    const suggestion = await suggestForTicket(ctx, settings, id, d.subject, d.body);
    return NextResponse.json({ id, suggestion }, { status: 201 });
  }
  if (d.action === "reply") {
    await dlpGate(ctx, settings.dlpMode, [d.body], "your reply");
    if (!(await addReply(ctx, d.id, d.body))) return jsonError("Ticket not found.", 404);
    return NextResponse.json({ success: true });
  }
  if (!(await setTicketStatus(ctx, d.id, d.status))) return jsonError("Only editors and admins can change a ticket's status.", 403);
  await audit(ctx, "ticket.status", d.id, d.status);
  return NextResponse.json({ success: true });
});
