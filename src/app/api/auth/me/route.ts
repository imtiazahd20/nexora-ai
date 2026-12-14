import { NextResponse } from "next/server";
import db from "@/lib/server/db";
import { config } from "@/lib/server/config";
import { getContext, isSuperAdmin } from "@/lib/server/workspace";
import { signupOpen } from "@/lib/server/signup";
import { googleEnabled } from "@/lib/server/google-auth";
import { ROLE_RANK } from "@/lib/permissions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Public: tells the browser whether to show sign-in, first-time setup, or the app. */
export async function GET() {
  const userCount = ((await db.prepare("SELECT COUNT(*) as c FROM users").get()) as { c: number }).c;
  const ctx = await getContext();
  if (!ctx) return NextResponse.json({ needsSetup: userCount === 0, setupCodeRequired: userCount === 0 && (!!process.env.NEXORA_SETUP_CODE || config.hosted), signupOpen: userCount > 0 && signupOpen(), googleEnabled: userCount > 0 && googleEnabled(), user: null });
  const workspaces = (await db.prepare(
    `SELECT w.id, w.name, m.role FROM memberships m JOIN workspaces w ON w.id = m.workspace_id WHERE m.user_id = ? ORDER BY w.created_at`
  ).all(ctx.userId)) as { id: string; name: string; role: string }[];
  const current = workspaces.find(w => w.id === ctx.workspaceId);
  return NextResponse.json({
    needsSetup: false,
    user: { id: ctx.userId, name: ctx.userName, email: ctx.email },
    isSuperAdmin: isSuperAdmin(ctx.email), role: ctx.role, roleRank: ROLE_RANK[ctx.role],
    workspace: { id: ctx.workspaceId, name: current?.name || "Workspace" },
    workspaces
  });
}
