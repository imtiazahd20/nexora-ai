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

const sha256 = (value: string) => crypto.createHash("sha256").update(value).digest("hex");

export async function createSession(userId: string, workspaceId: string) {
  const token = crypto.randomBytes(32).toString("base64url");
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_DAYS * 86_400_000);
  (await db.prepare("INSERT INTO sessions (token_hash, user_id, workspace_id, expires_at, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(sha256(token), userId, workspaceId, expires.toISOString(), now.toISOString()));
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, { httpOnly: true, sameSite: "lax", secure: config.hosted /* HTTPS-only when online; plain http is fine on your own computer */, path: "/", expires });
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
    `SELECT s.token_hash as tokenHash, s.expires_at as expiresAt, s.workspace_id as workspaceId,
            u.id as userId, u.name as userName, u.email, u.active, m.role
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       JOIN memberships m ON m.user_id = u.id AND m.workspace_id = s.workspace_id
      WHERE s.token_hash = ?`
  ).get(sha256(token))) as (RequestContext & { tokenHash: string; expiresAt: string; active: number }) | undefined;
  if (!row || !row.active || new Date(row.expiresAt) < new Date()) return null;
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
