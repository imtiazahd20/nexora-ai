import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import db from "@/lib/server/db";
import { AttemptLimiter, verifyPassword } from "@/lib/server/password";
import { audit, createSession } from "@/lib/server/workspace";
import { jsonError, readJson } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const limiter = new AttemptLimiter(6, 10 * 60_000);
const DUMMY_HASH = "scrypt$00000000000000000000000000000000$" + "00".repeat(64);

export async function POST(request: NextRequest) {
  const parsed = await readJson(request, z.object({ email: z.string().trim().toLowerCase().max(160), password: z.string().max(200) }));
  if (!parsed.ok) return parsed.response;
  const { email, password } = parsed.data;
  if (limiter.blocked(email)) return jsonError("Too many failed attempts. Wait a few minutes and try again.", 429);
  const user = (await db.prepare("SELECT id, name, password_hash as hash, active FROM users WHERE email = ?").get(email)) as { id: string; name: string; hash: string; active: number } | undefined;
  const ok = verifyPassword(password, user?.hash || DUMMY_HASH) && Boolean(user?.active);
  if (!ok || !user) { limiter.fail(email); return jsonError("That email or password is not correct.", 401); }
  const membership = (await db.prepare(
    "SELECT m.workspace_id as workspaceId FROM memberships m JOIN workspaces w ON w.id = m.workspace_id WHERE m.user_id = ? ORDER BY w.created_at LIMIT 1"
  ).get(user.id)) as { workspaceId: string } | undefined;
  if (!membership) return jsonError("Your account is not a member of any workspace yet. Ask an admin to add you.", 403);
  limiter.reset(email);
  await createSession(user.id, membership.workspaceId);
  (await audit({ workspaceId: membership.workspaceId, userId: user.id, userName: user.name }, "auth.login", email));
  return NextResponse.json({ success: true });
}
