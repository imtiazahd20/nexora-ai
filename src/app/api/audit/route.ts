import { NextResponse } from "next/server";
import db from "@/lib/server/db";
import { guarded } from "@/lib/server/workspace";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = guarded("manage", async (_request, { workspaceId }) => {
  const rows = (await db.prepare(
    "SELECT id, user_name as userName, action, target, detail, created_at as createdAt FROM audit_log WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 150"
  ).all(workspaceId));
  return NextResponse.json(rows);
});
