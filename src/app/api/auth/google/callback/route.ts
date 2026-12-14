import { NextRequest, NextResponse } from "next/server";
import { audit, createSession } from "@/lib/server/workspace";
import { googleEnabled, OAUTH_COOKIE, profileFromCode, userForGoogle } from "@/lib/server/google-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Public: Google sends the person back here. We verify, then sign in (or create a Viewer account). */
export async function GET(request: NextRequest) {
  const fail = (reason: string) => { const r = NextResponse.redirect(new URL(`/?auth_error=${encodeURIComponent(reason)}`, request.url)); r.cookies.delete({ name: OAUTH_COOKIE, path: "/api/auth/google" }); return r; };
  if (!googleEnabled()) return fail("google_off");
  const sp = request.nextUrl.searchParams;
  if (sp.get("error")) return fail("Google sign-in was cancelled.");
  const [state, verifier] = (request.cookies.get(OAUTH_COOKIE)?.value || "").split(".");
  const code = sp.get("code") || "";
  if (!state || !verifier || !code || sp.get("state") !== state) return fail("That sign-in link expired. Please try again.");
  try {
    const result = await userForGoogle(await profileFromCode(request, code, verifier));
    if (!result.ok) return fail(result.error);
    await createSession(result.userId, result.workspaceId);
    await audit({ workspaceId: result.workspaceId, userId: result.userId, userName: result.name }, result.created ? "account.signup" : "auth.login", "google", result.created ? "Sign-up with Google as Viewer" : "Signed in with Google");
    const res = NextResponse.redirect(new URL("/", request.url));
    res.cookies.delete({ name: OAUTH_COOKIE, path: "/api/auth/google" });
    return res;
  } catch (err) {
    return fail(err instanceof Error ? err.message : "Google sign-in failed.");
  }
}
