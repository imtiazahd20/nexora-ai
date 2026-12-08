import "server-only";
import crypto, { randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import db from "@/lib/server/db";
import { config } from "@/lib/server/config";
import { HttpError, jsonError } from "@/lib/server/http";
import { can, type Permission, type Role } from "@/lib/permissions";

/**
 * Request context: who is calling, which workspace (tenant) they are in and what role they have.
 * Every API route goes through `guarded()`, which rejects people who are not signed in or whose
 * role does not allow the action. Every database query filters by `workspaceId`, so a person in
 * one workspace can never read another workspace's data.
 */
export type RequestContext = {
  userId: string;
  userName: string;
  email: string;
  workspaceId: string;
  role: Role;
};

export const SESSION_COOKIE = "nexora_session";
const SESSION_DAYS = 14;

/** Only the super admin stays signed in for the full period; everybody else must sign in again every day. */
export const superAdminEmail = () => (process.env.SUPER_ADMIN_EMAIL || "").trim().toLowerCase();
/** The super admin's email comes from the SUPER_ADMIN_EMAIL setting, never from the code. With no setting, nobody is exempt. */
export const isSuperAdmin = (email: string | null | undefined) => { const owner = superAdminEmail(); return Boolean(owner) && (email || "").trim().toLowerCase() === owner; };
/** Day boundaries use Dhaka time (UTC+6, no daylight saving). */
const DAY_MS = 86_400_000;
const DHAKA_OFFSET_MS = 6 * 3_600_000;
export const isDailyLogout = (email: string) => !isSuperAdmin(email);
/** The most recent 12:00 AM in Dhaka at or before `t`. */
export const dhakaDayStart = (t: number) => Math.floor((t + DHAKA_OFFSET_MS) / DAY_MS) * DAY_MS - DHAKA_OFFSET_MS;

const sha256 = (value: string) => crypto.createHash("sha256").update(value).digest("hex");

export async function createSession(userId: string, workspaceId: string) {
  const token = crypto.randomBytes(32).toString("base64url");
  const now = new Date();
  const owner = (await db.prepare("SELECT email FROM users WHERE id = ?").get(userId)) as { email: string } | undefined;
  // Everyone except the owner account is signed out at the next 12:00 AM (Dhaka time).
  const expires = owner && isDailyLogout(owner.email)
    ? new Date(dhakaDayStart(now.getTime()) + DAY_MS)
    : new Date(now.getTime() + SESSION_DAYS * 86_400_000);
  (await db.prepare("INSERT INTO sessions (token_hash, user_id, workspace_id, expires_at, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(sha256(token), userId, workspaceId, expires.toISOString(), now.toISOString()));
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, { httpOnly: true, sameSite: "lax", secure: config.hosted /* HTTPS-only when online; plain http is fine on your own computer */, path: "/", expires });
}

/**
 * Protects the super admin account: nobody else may change, pause, remove or reset it, and even the super admin
 * cannot demote or pause it. Returns the refusal message, or null when the change is allowed.
 */
export function superAdminChangeBlocked(callerEmail: string, targetEmail: string, change: { role?: string; active?: boolean; remove?: boolean }): { error: string; status: number } | null {
  if (!isSuperAdmin(targetEmail)) return null;
  if (!isSuperAdmin(callerEmail)) return { error: "Only the super admin can change the super admin account.", status: 403 };
  if ((change.role && change.role !== "admin") || change.active === false || change.remove) return { error: "The super admin account cannot be demoted, paused or removed.", status: 409 };
  return null;
}

/** Signs out everybody except the super admin (removes their session records only; accounts and data are untouched). Returns how many sessions ended. */
export async function signOutEveryoneElse(): Promise<number> {
  const keep = (await db.prepare("SELECT id FROM users WHERE lower(email) = ?").all(superAdminEmail())) as { id: string }[];
  const rows = (await db.prepare("SELECT token_hash as tokenHash, user_id as userId FROM sessions").all()) as { tokenHash: string; userId: string }[];
  const keepIds = new Set(keep.map(k => k.id));
  const doomed = rows.filter(r => !keepIds.has(r.userId));
  for (const r of doomed) await db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(r.tokenHash);
  return doomed.length;
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) (await db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(sha256(token)));
  jar.delete(SESSION_COOKIE);
}

/** Returns the signed-in person, or null. Expired sessions and removed members are rejected. */
export async function getContext(): Promise<RequestContext | null> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const row = (await db.prepare(
    `SELECT s.token_hash as tokenHash, s.expires_at as expiresAt, s.created_at as createdAt, s.workspace_id as workspaceId,
            u.id as userId, u.name as userName, u.email, u.active, m.role
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       JOIN memberships m ON m.user_id = u.id AND m.workspace_id = s.workspace_id
      WHERE s.token_hash = ?`
  ).get(sha256(token))) as (RequestContext & { tokenHash: string; expiresAt: string; createdAt: string; active: number }) | undefined;
  if (!row || !row.active || new Date(row.expiresAt) < new Date()) return null;
  // Daily sign-out: a session started before today's 12:00 AM (Dhaka) is no longer valid, even an older long-lived one.
  if (isDailyLogout(row.email) && new Date(row.createdAt).getTime() < dhakaDayStart(Date.now())) {
    await db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(row.tokenHash);
    return null;
  }
  return { userId: row.userId, userName: row.userName, email: row.email, workspaceId: row.workspaceId, role: row.role };
}

export async function requireContext(permission: Permission): Promise<RequestContext> {
  const ctx = await getContext();
  if (!ctx) throw new HttpError("Please sign in to continue.", 401);
  if (!can(ctx.role, permission)) throw new HttpError("Your role does not allow this action. Ask a workspace admin.", 403);
  return ctx;
}

type Handler = (request: NextRequest, ctx: RequestContext) => Promise<Response | NextResponse>;

/** Wraps an API handler with sign-in + role checks and consistent error responses. */
export function guarded(permission: Permission, handler: Handler) {
  return async (request: NextRequest) => {
    try {
      const ctx = await requireContext(permission);
      return await handler(request, ctx);
    } catch (error) {
      if (error instanceof HttpError) return jsonError(error.message, error.status);
      console.error("[api] unexpected error", error);
      return jsonError("Something went wrong on the server. Please try again.", 500);
    }
  };
}

/** Durable audit trail: who did what, when. Visible to admins in Governance. */
export async function audit(ctx: Pick<RequestContext, "workspaceId" | "userId" | "userName">, action: string, target = "", detail = "") {
  (await db.prepare("INSERT INTO audit_log (id, workspace_id, user_id, user_name, action, target, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(randomUUID(), ctx.workspaceId, ctx.userId, ctx.userName, action, target.slice(0, 200), detail.slice(0, 500), new Date().toISOString()));
}
