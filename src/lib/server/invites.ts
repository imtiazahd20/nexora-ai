import "server-only";
import crypto from "node:crypto";
import db from "@/lib/server/db";
import { hashPassword } from "@/lib/server/password";

const sha256 = (v: string) => crypto.createHash("sha256").update(v).digest("hex");
const INVITE_DAYS = 7;

/** Creates a one-time invite token (only its hash is stored). */
export async function createInvite(userId: string, workspaceId: string) {
  const token = crypto.randomBytes(32).toString("base64url");
  const now = new Date();
  await db.prepare("DELETE FROM invites WHERE user_id = ? AND workspace_id = ?").run(userId, workspaceId);
  await db.prepare("INSERT INTO invites (token_hash, user_id, workspace_id, expires_at, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(sha256(token), userId, workspaceId, new Date(now.getTime() + INVITE_DAYS * 86_400_000).toISOString(), now.toISOString());
  return token;
}

/** Sets the person's password from a valid invite and consumes it. Returns who joined, or null. */
export async function acceptInvite(token: string, password: string) {
  const row = (await db.prepare(
    `SELECT i.user_id as userId, i.workspace_id as workspaceId, i.expires_at as expiresAt, u.name, u.email, u.active
       FROM invites i JOIN users u ON u.id = i.user_id WHERE i.token_hash = ?`
  ).get(sha256(token))) as { userId: string; workspaceId: string; expiresAt: string; name: string; email: string; active: number } | undefined;
  if (!row || !row.active || new Date(row.expiresAt) < new Date()) return null;
  await db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(hashPassword(password), row.userId);
  await db.prepare("DELETE FROM invites WHERE token_hash = ?").run(sha256(token));
  return row;
}
