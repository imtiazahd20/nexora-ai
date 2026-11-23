import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import db from "@/lib/server/db";
import { SESSION_COOKIE, getContext } from "@/lib/server/workspace";
import { cookies } from "next/headers";
import crypto from "node:crypto";
import { jsonError, readJson } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Moves the current sign-in to another workspace the person belongs to. */
export async function POST(request: NextRequest) {
  const ctx = await getContext();
  if (!ctx) return jsonError("Please sign in to continue.", 401);
  const parsed = await readJson(request, z.object({ workspaceId: z.string().min(1).max(100) }));
  if (!parsed.ok) return parsed.response;
  const member = (await db.prepare("SELECT 1 FROM memberships WHERE user_id = ? AND workspace_id = ?").get(ctx.userId, parsed.data.workspaceId));
  if (!member) return jsonError("You are not a member of that workspace.", 403);
  const token = (await cookies()).get(SESSION_COOKIE)?.value || "";
  (await db.prepare("UPDATE sessions SET workspace_id = ? WHERE token_hash = ?").run(parsed.data.workspaceId, crypto.createHash("sha256").update(token).digest("hex")));
  return NextResponse.json({ success: true });
}
