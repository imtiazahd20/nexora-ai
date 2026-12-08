import { NextResponse } from "next/server";
import { audit, guarded, signOutEveryoneElse } from "@/lib/server/workspace";
import { isSuperAdmin } from "@/lib/permissions";
import { jsonError } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Super admin only: ends every other person's sign-in right now (they can sign in again straight away). */
export const POST = guarded("manage", async (_request, ctx) => {
  if (!isSuperAdmin(ctx.email)) return jsonError("Only the NEXORA super admin can sign everyone out.", 403);
  const ended = await signOutEveryoneElse();
  await audit(ctx, "auth.signout_all", `${ended} sign-in(s) ended`);
  return NextResponse.json({ success: true, ended });
});
