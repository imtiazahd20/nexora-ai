import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import db from "@/lib/server/db";
import { hashPassword } from "@/lib/server/password";
import { audit, guarded, dhakaDayStart, isDailyLogout, isSuperAdmin, superAdminChangeBlocked } from "@/lib/server/workspace";
import { jsonError, readJson } from "@/lib/server/http";
import { credentialFields } from "@/lib/server/credentials";
import { ROLES } from "@/lib/permissions";
import { config } from "@/lib/server/config";
import { createInvite } from "@/lib/server/invites";
import { inviteEmail, mailConfigured, sendMail } from "@/lib/server/mailer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const roleSchema = z.enum(ROLES as [string, ...string[]], { errorMap: () => ({ message: "Choose a role: viewer, editor or admin." }) });

async function adminCount(workspaceId: string) {
  return ((await db.prepare("SELECT COUNT(*) as c FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = ? AND m.role = 'admin' AND u.active = 1").get(workspaceId)) as { c: number }).c;
}

export const GET = guarded("read", async (_request, { workspaceId }) => {
  const members = (await db.prepare(
    `SELECT u.id, u.name, u.email, u.active, m.role, u.created_at as createdAt
       FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = ? ORDER BY u.created_at`
  ).all(workspaceId)) as { id: string; email: string; active: number }[];
  // "Signed in" = has a live session; everyone except the super admin loses theirs at 12:00 AM Dhaka time.
  const sessions = (await db.prepare("SELECT user_id as userId, expires_at as expiresAt, created_at as createdAt FROM sessions").all()) as { userId: string; expiresAt: string; createdAt: string }[];
  const now = Date.now(), dayStart = dhakaDayStart(now);
  const signedIn = new Set(sessions
    .filter(x => new Date(x.expiresAt).getTime() > now)
    .map(x => ({ ...x, email: members.find(m => m.id === x.userId)?.email }))
    .filter(x => x.email && (!isDailyLogout(x.email) || new Date(x.createdAt).getTime() >= dayStart))
    .map(x => x.userId));
  return NextResponse.json(members.map(m => ({ ...m, active: Boolean(m.active), signedIn: signedIn.has(m.id), superAdmin: isSuperAdmin(m.email) })));
});

/**
 * Adds a person to this workspace and emails them. With no password given, the email carries a one-time
 * link where they choose their own password; with a password, the admin shares it themselves.
 */
export const POST = guarded("manage", async (request: NextRequest, ctx) => {
  const parsed = await readJson(request, z.object({ name: credentialFields.name, email: credentialFields.email, password: z.string().max(200).optional(), role: roleSchema }));
  if (!parsed.ok) return parsed.response;
  const { name, email, role } = parsed.data;
  const password = parsed.data.password?.trim() || "";
  if (password && password.length < 8) return jsonError("Use at least 8 characters for the password, or leave it empty to email an invitation link.");
  let user = (await db.prepare("SELECT id, name, password_hash as hash FROM users WHERE email = ?").get(email)) as { id: string; name: string; hash: string } | undefined;
  let needsPassword = false;
  if (user) {
    if ((await db.prepare("SELECT 1 FROM memberships WHERE user_id = ? AND workspace_id = ?").get(user.id, ctx.workspaceId))) return jsonError("That person is already in this workspace.", 409);
  } else {
    user = { id: randomUUID(), name, hash: "" };
    needsPassword = !password;
    const hash = password ? hashPassword(password) : hashPassword(randomUUID() + randomUUID()); // unusable until they accept the invitation
    (await db.prepare("INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)").run(user.id, email, name, hash, new Date().toISOString()));
  }
  (await db.prepare("INSERT INTO memberships (user_id, workspace_id, role) VALUES (?, ?, ?)").run(user.id, ctx.workspaceId, role));
  (await audit(ctx, "team.member_added", email, `Role: ${role}`));

  const base = config.mail.publicUrl || request.nextUrl.origin;
  const link = needsPassword ? `${base}/?invite=${await createInvite(user.id, ctx.workspaceId)}` : base;
  const ws = (await db.prepare("SELECT name FROM workspaces WHERE id = ?").get(ctx.workspaceId)) as { name: string } | undefined;
  let emailed = false; let emailError = "";
  if (mailConfigured()) {
    try {
      await sendMail(email, inviteEmail({ name: user.name || name, inviterName: ctx.userName, workspaceName: ws?.name || "your", role, link, needsPassword, email }));
      emailed = true;
      (await audit(ctx, "team.invite_emailed", email));
    } catch (e) {
      console.error("[mail] invitation failed", e);
      emailError = "The invitation email could not be sent. Check the email settings, or share the link yourself.";
    }
  }
  return NextResponse.json({ success: true, emailed, emailError, inviteLink: emailed ? undefined : needsPassword ? link : undefined, mailConfigured: mailConfigured() }, { status: 201 });
});

export const PATCH = guarded("manage", async (request: NextRequest, ctx) => {
  const parsed = await readJson(request, z.object({ userId: z.string().min(1), role: roleSchema.optional(), active: z.boolean().optional(), resetPassword: z.boolean().optional() }));
  if (!parsed.ok) return parsed.response;
  const { userId, role, active, resetPassword } = parsed.data;
  const member = (await db.prepare("SELECT m.role, u.email FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.user_id = ? AND m.workspace_id = ?").get(userId, ctx.workspaceId)) as { role: string; email: string } | undefined;
  if (!member) return jsonError("Person not found in this workspace.", 404);
  const blocked = superAdminChangeBlocked(ctx.email, member.email, { role, active, remove: resetPassword && ctx.userId !== userId });
  if (blocked) return jsonError(blocked.error, blocked.status);
  if (member.role === "admin" && ((role && role !== "admin") || active === false) && (await adminCount(ctx.workspaceId)) <= 1) {
    return jsonError("A workspace needs at least one active admin.", 409);
  }
  if (role) { (await db.prepare("UPDATE memberships SET role = ? WHERE user_id = ? AND workspace_id = ?").run(role, userId, ctx.workspaceId)); (await audit(ctx, "team.role_changed", member.email, `${member.role} → ${role}`)); }
  if (active !== undefined) {
    (await db.prepare("UPDATE users SET active = ? WHERE id = ?").run(active ? 1 : 0, userId));
    if (!active) (await db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId));
    (await audit(ctx, active ? "team.member_enabled" : "team.member_disabled", member.email));
  }
  if (resetPassword) {
    // No email is needed: the admin gets a one-time link (valid 7 days) to give to the person. Their current sessions end now.
    await db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
    const link = `${config.mail.publicUrl || request.nextUrl.origin}/?invite=${await createInvite(userId, ctx.workspaceId)}`;
    await audit(ctx, "team.password_reset_issued", member.email);
    return NextResponse.json({ success: true, resetLink: link });
  }
  return NextResponse.json({ success: true });
});

export const DELETE = guarded("manage", async (request: NextRequest, ctx) => {
  const userId = request.nextUrl.searchParams.get("userId");
  if (!userId) return jsonError("Person id is required.");
  const member = (await db.prepare("SELECT m.role, u.email FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.user_id = ? AND m.workspace_id = ?").get(userId, ctx.workspaceId)) as { role: string; email: string } | undefined;
  if (!member) return jsonError("Person not found in this workspace.", 404);
  if (userId === ctx.userId) return jsonError("You cannot remove yourself.", 409);
  const blocked = superAdminChangeBlocked(ctx.email, member.email, { remove: true });
  if (blocked) return jsonError(blocked.error, blocked.status);
  if (member.role === "admin" && (await adminCount(ctx.workspaceId)) <= 1) return jsonError("A workspace needs at least one active admin.", 409);
  (await db.prepare("DELETE FROM memberships WHERE user_id = ? AND workspace_id = ?").run(userId, ctx.workspaceId));
  (await db.prepare("DELETE FROM sessions WHERE user_id = ? AND workspace_id = ?").run(userId, ctx.workspaceId));
  (await audit(ctx, "team.member_removed", member.email));
  return NextResponse.json({ success: true });
});
