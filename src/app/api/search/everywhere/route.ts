import { NextRequest, NextResponse } from "next/server";
import { guarded } from "@/lib/server/workspace";
import { jsonError } from "@/lib/server/http";
import { searchEverywhere } from "@/lib/server/everywhere";
import { KINDS, type Kind } from "@/lib/everywhere-kinds";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Search emails, meetings, chat, tickets, CRM and files in one place. Respects each item's access level. */
export const GET = guarded("read", async (request: NextRequest, ctx) => {
  const q = (request.nextUrl.searchParams.get("q") || "").trim();
  if (!q) return jsonError("Enter something to search for.");
  if (q.length > 500) return jsonError("Search text is too long.");
  const k = request.nextUrl.searchParams.get("kind") || "all";
  const kind = (KINDS as readonly string[]).includes(k) ? (k as Kind) : "all";
  const hits = await searchEverywhere({ workspaceId: ctx.workspaceId, role: ctx.role, query: q, kind });
  return NextResponse.json(hits);
});
