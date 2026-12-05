import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { dlpGate } from "@/lib/server/guardrails";
import { composeRequest, listCatalog } from "@/lib/server/service-catalog";
import { getSettings } from "@/lib/server/settings";
import { suggestForTicket } from "@/lib/server/ticket-suggest";
import { createTicket } from "@/lib/server/tickets";
import { audit, guarded } from "@/lib/server/workspace";
import { HttpError, jsonError, readJson } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Raises a ticket from a catalogue request type. The answers are checked against that type's questions. */
export const POST = guarded("chat", async (request: NextRequest, ctx) => {
  const parsed = await readJson(request, z.object({ itemId: z.string().min(1, "Choose a request type."), answers: z.record(z.string(), z.string()).default({}) }));
  if (!parsed.ok) return parsed.response;
  try {
    const item = (await listCatalog(ctx.workspaceId)).find(i => i.id === parsed.data.itemId);
    if (!item) return jsonError("That request type no longer exists.", 404);
    const body = composeRequest(item, parsed.data.answers);
    const settings = await getSettings(ctx.workspaceId);
    await dlpGate(ctx, settings.dlpMode, [item.name, body], "your request");
    const id = await createTicket(ctx, { category: item.category, priority: item.priority, subject: item.name, body });
    await audit(ctx, "ticket.created", item.name.slice(0, 80), item.category);
    const suggestion = await suggestForTicket(ctx, settings, id, item.name, body);
    return NextResponse.json({ id, suggestion }, { status: 201 });
  } catch (e) { if (e instanceof HttpError) return jsonError(e.message, e.status); throw e; }
});
