import { NextRequest, NextResponse } from "next/server";
import { retriever } from "@/lib/server/retrieval";
import { audit, guarded } from "@/lib/server/workspace";
import { jsonError } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Shows exactly which passages the AI would receive for a question. Used by "Test search" in the Knowledge hub. */
export const GET = guarded("read", async (request: NextRequest, ctx) => {
  const q = (request.nextUrl.searchParams.get("q") || "").trim();
  if (!q) return jsonError("Enter something to search for.");
  if (q.length > 500) return jsonError("Search text is too long.");
  const results = await retriever.search({ workspaceId: ctx.workspaceId, role: ctx.role, query: q, limit: 8 });
  return NextResponse.json(results.map(r => ({ documentId: r.documentId, documentName: r.documentName, score: r.score, via: r.via, text: r.text.slice(0, 600) })));
});
