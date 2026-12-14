import "server-only";
import crypto, { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import db from "@/lib/server/db";
import { hashPassword } from "@/lib/server/password";
import { signupOpen } from "@/lib/server/signup";
import { config } from "@/lib/server/config";

/**
 * "Sign in with Google" (OpenID Connect, authorization-code flow with PKCE). It is OFF until both
 * GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are set. Creating those in Google Cloud is free.
 */
export const googleEnabled = () => Boolean(process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim());

export const OAUTH_COOKIE = "nexora_oauth";
const b64 = (buf: Buffer) => buf.toString("base64url");

/** The address Google sends people back to. It must be listed in the Google Cloud OAuth client. */
export function redirectUri(request: NextRequest) {
  const base = config.mail.publicUrl || `${request.headers.get("x-forwarded-proto") || request.nextUrl.protocol.replace(":", "")}://${request.headers.get("x-forwarded-host") || request.headers.get("host")}`;
  return `${base.replace(/\/$/, "")}/api/auth/google/callback`;
}

export function newLoginRequest(request: NextRequest) {
  const state = b64(crypto.randomBytes(24));
  const verifier = b64(crypto.randomBytes(32));
  const challenge = b64(crypto.createHash("sha256").update(verifier).digest());
  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID!.trim(), redirect_uri: redirectUri(request), response_type: "code",
    scope: "openid email profile", state, code_challenge: challenge, code_challenge_method: "S256", prompt: "select_account"
  });
  return { url: `https://accounts.google.com/o/oauth2/v2/auth?${params}`, cookie: `${state}.${verifier}` };
}

export type GoogleProfile = { email: string; name: string };

/** Exchanges the code with Google (over TLS) and checks the ID token claims. Throws a plain-language error. */
export async function profileFromCode(request: NextRequest, code: string, verifier: string): Promise<GoogleProfile> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code, client_id: process.env.GOOGLE_CLIENT_ID!.trim(), client_secret: process.env.GOOGLE_CLIENT_SECRET!.trim(),
      redirect_uri: redirectUri(request), grant_type: "authorization_code", code_verifier: verifier
    })
  });
  if (!res.ok) throw new Error("Google did not accept the sign-in. Please try again.");
  const { id_token } = (await res.json()) as { id_token?: string };
  const payload = id_token?.split(".")[1];
  if (!payload) throw new Error("Google did not return an identity.");
  const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { iss?: string; aud?: string; exp?: number; email?: string; email_verified?: boolean; name?: string };
  const okIssuer = claims.iss === "https://accounts.google.com" || claims.iss === "accounts.google.com";
  if (!okIssuer || claims.aud !== process.env.GOOGLE_CLIENT_ID!.trim() || !claims.exp || claims.exp * 1000 < Date.now()) throw new Error("The Google sign-in could not be verified.");
  if (!claims.email || claims.email_verified !== true) throw new Error("Your Google email is not verified.");
  return { email: claims.email.trim().toLowerCase(), name: (claims.name || claims.email.split("@")[0]).slice(0, 80) };
}

export type GoogleUser = { ok: true; userId: string; workspaceId: string; name: string; created: boolean } | { ok: false; error: string };

/** Signs in the matching account, or creates a Viewer account (when open sign-up is on). */
export async function userForGoogle(profile: GoogleProfile): Promise<GoogleUser> {
  const existing = (await db.prepare("SELECT id, name, active FROM users WHERE email = ?").get(profile.email)) as { id: string; name: string; active: number } | undefined;
  if (existing) {
    if (!existing.active) return { ok: false, error: "This account is paused. Ask your admin." };
    const m = (await db.prepare("SELECT m.workspace_id as workspaceId FROM memberships m JOIN workspaces w ON w.id = m.workspace_id WHERE m.user_id = ? ORDER BY w.created_at LIMIT 1").get(existing.id)) as { workspaceId: string } | undefined;
    if (!m) return { ok: false, error: "Your account is not a member of any workspace yet. Ask an admin to add you." };
    return { ok: true, userId: existing.id, workspaceId: m.workspaceId, name: existing.name, created: false };
  }
  if (!signupOpen()) return { ok: false, error: "Sign-up is closed. Ask your admin for an invitation." };
  const workspace = (await db.prepare("SELECT id FROM workspaces ORDER BY created_at LIMIT 1").get()) as { id: string } | undefined;
  if (!workspace) return { ok: false, error: "NEXORA is not set up yet." };
  const userId = randomUUID();
  await db.transaction(async tx => {
    await tx.prepare("INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)").run(userId, profile.email, profile.name, hashPassword(crypto.randomBytes(24).toString("base64url")), new Date().toISOString());
    await tx.prepare("INSERT INTO memberships (user_id, workspace_id, role) VALUES (?, ?, 'viewer')").run(userId, workspace.id);
  });
  return { ok: true, userId, workspaceId: workspace.id, name: profile.name, created: true };
}
