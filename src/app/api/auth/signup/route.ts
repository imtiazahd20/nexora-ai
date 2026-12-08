import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import db from "@/lib/server/db";
import { AttemptLimiter } from "@/lib/server/password";
import { audit, createSession } from "@/lib/server/workspace";
import { createViewerAccount, signupOpen } from "@/lib/server/signup";
import { credentialFields } from "@/lib/server/credentials";
import { jsonError, readJson } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const limiter = new AttemptLimiter(5, 60 * 60_000); // 5 new accounts per hour per network address

/** Public: a new person creates their own account. They start as a Viewer; an admin can raise their access. */
export async function POST(request: NextRequest) {
  if (!signupOpen()) return jsonError("Sign-up is closed. Ask your admin for an invitation.", 403);
  const parsed = await readJson(request, z.object(credentialFields));
  if (!parsed.ok) return parsed.response;
  const userCount = ((await db.prepare("SELECT COUNT(*) as c FROM users").get()) as { c: number }).c;
  if (userCount === 0) return jsonError("NEXORA is not set up yet. The first person must create the admin account.", 409);
  const key = request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
  if (limiter.blocked(key)) return jsonError("Too many new accounts from this connection. Try again in an hour.", 429);
  const { name, email, password } = parsed.data;
  const result = await createViewerAccount(name, email, password);
  if (!result.ok) return jsonError(result.error, result.status);
  limiter.fail(key);
  await createSession(result.userId, result.workspaceId);
  await audit({ workspaceId: result.workspaceId, userId: result.userId, userName: name }, "account.signup", email, "Self sign-up as Viewer");
  return NextResponse.json({ success: true }, { status: 201 });
}
