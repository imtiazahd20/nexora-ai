import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import db from "@/lib/server/db";
import { hashPassword } from "@/lib/server/password";
import { audit, guarded } from "@/lib/server/workspace";
import { jsonError, readJson } from "@/lib/server/http";
import { credentialFields } from "@/lib/server/credentials";
import { ROLES } from "@/lib/permissions";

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
  ).all(workspaceId)) as { active: number }[];
  return NextResponse.json(members.map(m => ({ ...m, active: Boolean(m.active) })));
});

/** Adds a person to this workspace. New people get a password the admin shares with them. */
export const POST = guarded("manage", async (request: NextRequest, ctx) => {
  const parsed = await readJson(request, z.object({ ...credentialFields, role: roleSchema }));
  if (!parsed.ok) return parsed.response;
  const { name, email, password, role } = parsed.data;
  let user = (await db.prepare("SELECT id FROM users WHERE email = ?").get(email)) as { id: string } | undefined;
  if (user) {
    if ((await db.prepare("SELECT 1 FROM memberships WHERE user_id = ? AND workspace_id = ?").get(user.id, ctx.workspaceId))) return jsonError("That person is already in this workspace.", 409);
  } else {
    user = { id: randomUUID() };
    (await db.prepare("INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)").run(user.id, email, name, hashPassword(password), new Date().toISOString()));
  }
  (await db.prepare("INSERT INTO memberships (user_id, workspace_id, role) VALUES (?, ?, ?)").run(user.id, ctx.workspaceId, role));
  (await audit(ctx, "team.member_added", email, `Role: ${role}`));
  return NextResponse.json({ success: true }, { status: 201 });
});

export const PATCH = guarded("manage", async (request: NextRequest, ctx) => {
  const parsed = await readJson(request, z.object({ userId: z.string().min(1), role: roleSchema.optional(), active: z.boolean().optional() }));
  if (!parsed.ok) return parsed.response;
  const { userId, role, active } = parsed.data;
  const member = (await db.prepare("SELECT m.role, u.email FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.user_id = ? AND m.workspace_id = ?").get(userId, ctx.workspaceId)) as { role: string; email: string } | undefined;
  if (!member) return jsonError("Person not found in this workspace.", 404);
  if (member.role === "admin" && ((role && role !== "admin") || active === false) && (await adminCount(ctx.workspaceId)) <= 1) {
    return jsonError("A workspace needs at least one active admin.", 409);
  }
  if (role) { (await db.prepare("UPDATE memberships SET role = ? WHERE user_id = ? AND workspace_id = ?").run(role, userId, ctx.workspaceId)); (await audit(ctx, "team.role_changed", member.email, `${member.role} → ${role}`)); }
  if (active !== undefined) {
    (await db.prepare("UPDATE users SET active = ? WHERE id = ?").run(active ? 1 : 0, userId));
    if (!active) (await db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId));
    (await audit(ctx, active ? "team.member_enabled" : "team.member_disabled", member.email));
  }
  return NextResponse.json({ success: true });
});

export const DELETE = guarded("manage", async (request: NextRequest, ctx) => {
  const userId = request.nextUrl.searchParams.get("userId");
  if (!userId) return jsonError("Person id is required.");
  const member = (await db.prepare("SELECT m.role, u.email FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.user_id = ? AND m.workspace_id = ?").get(userId, ctx.workspaceId)) as { role: string; email: string } | undefined;
  if (!member) return jsonError("Person not found in this workspace.", 404);
  if (userId === ctx.userId) return jsonError("You cannot remove yourself.", 409);
  if (member.role === "admin" && (await adminCount(ctx.workspaceId)) <= 1) return jsonError("A workspace needs at least one active admin.", 409);
  (await db.prepare("DELETE FROM memberships WHERE user_id = ? AND workspace_id = ?").run(userId, ctx.workspaceId));
  (await db.prepare("DELETE FROM sessions WHERE user_id = ? AND workspace_id = ?").run(userId, ctx.workspaceId));
  (await audit(ctx, "team.member_removed", member.email));
  return NextResponse.json({ success: true });
});
