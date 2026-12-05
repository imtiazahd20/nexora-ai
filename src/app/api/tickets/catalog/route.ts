import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { addItem, listCatalog, removeItem } from "@/lib/server/service-catalog";
import { TICKET_CATEGORIES, TICKET_PRIORITIES } from "@/lib/server/tickets";
import { audit, guarded } from "@/lib/server/workspace";
import { HttpError, jsonError, readJson } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = guarded("chat", async (_r: NextRequest, ctx) => NextResponse.json({ items: await listCatalog(ctx.workspaceId) }));

export const POST = guarded("manage", async (request: NextRequest, ctx) => {
  const parsed = await readJson(request, z.object({
    name: z.string().trim().min(3, "Give the request type a name.").max(80),
    description: z.string().trim().max(200).default(""),
    category: z.enum(TICKET_CATEGORIES), priority: z.enum(TICKET_PRIORITIES).default("normal"),
    fields: z.array(z.object({ label: z.string().max(80), required: z.boolean().default(false) })).max(8)
  }));
  if (!parsed.ok) return parsed.response;
  try {
    const id = await addItem(ctx, parsed.data);
    await audit(ctx, "catalog.added", parsed.data.name);
    return NextResponse.json({ id }, { status: 201 });
  } catch (e) { if (e instanceof HttpError) return jsonError(e.message, e.status); throw e; }
});

export const DELETE = guarded("manage", async (request: NextRequest, ctx) => {
  const id = request.nextUrl.searchParams.get("id");
  if (!id) return jsonError("Choose a request type.");
  try { await removeItem(ctx.workspaceId, id); await audit(ctx, "catalog.removed", id); return NextResponse.json({ success: true }); }
  catch (e) { if (e instanceof HttpError) return jsonError(e.message, e.status); throw e; }
});
