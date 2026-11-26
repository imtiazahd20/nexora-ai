import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import db from "@/lib/server/db";
import { audit, guarded } from "@/lib/server/workspace";
import { jsonError, readJson } from "@/lib/server/http";
import { can, type Role } from "@/lib/permissions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Shares an agent or automation with another workspace you belong to by copying it there.
 * The copy is independent (later edits do not travel), and you need the editor role or higher in the target.
 */
export const POST = guarded("write", async (request: NextRequest, ctx) => {
  const parsed = await readJson(request, z.object({ kind: z.enum(["agent", "automation"]), id: z.string().min(1).max(100), targetWorkspaceId: z.string().min(1).max(100) }));
  if (!parsed.ok) return parsed.response;
  const { kind, id, targetWorkspaceId } = parsed.data;
  if (targetWorkspaceId === ctx.workspaceId) return jsonError("Choose a different workspace.");
  const member = (await db.prepare("SELECT role FROM memberships WHERE user_id = ? AND workspace_id = ?").get(ctx.userId, targetWorkspaceId)) as { role: Role } | undefined;
  if (!member || !can(member.role, "write")) return jsonError("You need the editor role or higher in the other workspace to share into it.", 403);
  const target = (await db.prepare("SELECT name FROM workspaces WHERE id = ?").get(targetWorkspaceId)) as { name: string } | undefined;
  const now = new Date().toISOString(); const newId = randomUUID();
  const suffix = (name: string, taken: boolean) => (taken ? `${name} (shared)` : name).slice(0, 80);
  let name = "";
  if (kind === "agent") {
    const a = (await db.prepare("SELECT name, description, instructions, icon, use_knowledge as uk FROM agents WHERE id = ? AND workspace_id = ?").get(id, ctx.workspaceId)) as { name: string; description: string; instructions: string; icon: string; uk: number } | undefined;
    if (!a) return jsonError("Agent not found.", 404);
    name = suffix(a.name, !!(await db.prepare("SELECT 1 FROM agents WHERE workspace_id = ? AND name = ?").get(targetWorkspaceId, a.name)));
    await db.prepare("INSERT INTO agents (id, workspace_id, name, description, instructions, icon, use_knowledge, access, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'viewer', ?, ?)")
      .run(newId, targetWorkspaceId, name, a.description, a.instructions, a.icon || "bot", a.uk, now, now);
  } else {
    const a = (await db.prepare("SELECT name, description, steps FROM automations WHERE id = ? AND workspace_id = ?").get(id, ctx.workspaceId)) as { name: string; description: string; steps: string } | undefined;
    if (!a) return jsonError("Automation not found.", 404);
    name = suffix(a.name, !!(await db.prepare("SELECT 1 FROM automations WHERE workspace_id = ? AND name = ?").get(targetWorkspaceId, a.name)));
    await db.prepare("INSERT INTO automations (id, workspace_id, name, description, steps, access, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'viewer', ?, ?)")
      .run(newId, targetWorkspaceId, name, a.description, a.steps, now, now);
  }
  await audit(ctx, `${kind}.shared`, name, `to ${target?.name || targetWorkspaceId}`);
  await audit({ workspaceId: targetWorkspaceId, userId: ctx.userId, userName: ctx.userName }, `${kind}.received`, name, "shared from another workspace");
  return NextResponse.json({ id: newId, name, workspace: target?.name || "" }, { status: 201 });
});
