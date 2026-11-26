import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import db from "@/lib/server/db";
import { guarded } from "@/lib/server/workspace";
import { readJson } from "@/lib/server/http";
import { canSeeDocument } from "@/lib/permissions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Thumbs up / down on an answer. The vote counts for the documents the answer cited (one vote per person per
 * document, latest wins). Search then ranks well-rated documents slightly higher and poorly rated ones lower.
 */
export const POST = guarded("chat", async (request: NextRequest, ctx) => {
  const parsed = await readJson(request, z.object({ rating: z.union([z.literal(1), z.literal(-1), z.literal(0)]), documentIds: z.array(z.string().max(100)).max(10) }));
  if (!parsed.ok) return parsed.response;
  const now = new Date().toISOString();
  let counted = 0;
  for (const id of new Set(parsed.data.documentIds)) {
    const doc = (await db.prepare("SELECT access FROM documents WHERE id = ? AND workspace_id = ?").get(id, ctx.workspaceId)) as { access: string } | undefined;
    if (!doc || !canSeeDocument(ctx.role, (doc.access || "viewer") as never)) continue;
    if (parsed.data.rating === 0) await db.prepare("DELETE FROM doc_votes WHERE document_id = ? AND user_id = ?").run(id, ctx.userId);
    else await db.prepare("INSERT INTO doc_votes (workspace_id, document_id, user_id, vote, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (document_id, user_id) DO UPDATE SET vote = excluded.vote, updated_at = excluded.updated_at")
      .run(ctx.workspaceId, id, ctx.userId, parsed.data.rating, now);
    counted++;
  }
  return NextResponse.json({ counted });
});
