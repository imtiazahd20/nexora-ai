import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { AttemptLimiter } from "@/lib/server/password";
import { acceptInvite } from "@/lib/server/invites";
import { audit, createSession } from "@/lib/server/workspace";
import { jsonError, readJson } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const limiter = new AttemptLimiter(10, 10 * 60_000);

/** A person opens the link from their invitation email and chooses their password. */
export async function POST(request: NextRequest) {
  const parsed = await readJson(request, z.object({ token: z.string().min(20).max(200), password: z.string().min(8, "Use at least 8 characters for the password.").max(200) }));
  if (!parsed.ok) return parsed.response;
  const key = request.headers.get("x-forwarded-for") || "local";
  if (limiter.blocked(key)) return jsonError("Too many attempts. Wait a few minutes and try again.", 429);
  const joined = await acceptInvite(parsed.data.token, parsed.data.password);
  if (!joined) { limiter.fail(key); return jsonError("This invitation link is not valid any more. Ask your admin to send a new one.", 400); }
  await createSession(joined.userId, joined.workspaceId);
  await audit({ workspaceId: joined.workspaceId, userId: joined.userId, userName: joined.name }, "auth.invite_accepted", joined.email);
  return NextResponse.json({ success: true });
}
