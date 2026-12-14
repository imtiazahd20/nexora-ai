import { NextRequest, NextResponse } from "next/server";
import { config } from "@/lib/server/config";
import { googleEnabled, newLoginRequest, OAUTH_COOKIE } from "@/lib/server/google-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Public: starts "Sign in with Google" by sending the person to Google. */
export async function GET(request: NextRequest) {
  if (!googleEnabled()) return NextResponse.redirect(new URL("/?auth_error=google_off", request.url));
  const { url, cookie } = newLoginRequest(request);
  const res = NextResponse.redirect(url);
  res.cookies.set(OAUTH_COOKIE, cookie, { httpOnly: true, sameSite: "lax", secure: config.hosted, path: "/api/auth/google", maxAge: 600 });
  return res;
}
