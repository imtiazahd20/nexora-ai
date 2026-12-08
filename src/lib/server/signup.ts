import "server-only";
import { randomUUID } from "node:crypto";
import db from "@/lib/server/db";
import { hashPassword } from "@/lib/server/password";

/** Open sign-up is on unless NEXORA_SIGNUP is set to "off". */
export const signupOpen = () => (process.env.NEXORA_SIGNUP || "").trim().toLowerCase() !== "off";

export type SignupResult =
  | { ok: true; userId: string; workspaceId: string }
  | { ok: false; error: string; status: number };

/**
 * Creates a new account with the lowest role (Viewer) in the main workspace. An admin can give more access later
 * in Governance → Team & roles. Nothing about the first admin or any existing account changes.
 */
export async function createViewerAccount(name: string, email: string, password: string): Promise<SignupResult> {
  const workspace = (await db.prepare("SELECT id FROM workspaces ORDER BY created_at LIMIT 1").get()) as { id: string } | undefined;
  if (!workspace) return { ok: false, error: "NEXORA is not set up yet.", status: 409 };
  const existing = await db.prepare("SELECT id FROM users WHERE email = ?").get(email);
  if (existing) return { ok: false, error: "There is already an account with that email. Sign in instead.", status: 409 };
  const userId = randomUUID();
  const now = new Date().toISOString();
  await db.transaction(async tx => {
    await tx.prepare("INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)").run(userId, email, name, hashPassword(password), now);
    await tx.prepare("INSERT INTO memberships (user_id, workspace_id, role) VALUES (?, ?, 'viewer')").run(userId, workspace.id);
  });
  return { ok: true, userId, workspaceId: workspace.id };
}
