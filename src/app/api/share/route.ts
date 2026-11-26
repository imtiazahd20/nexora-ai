import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import db from "@/lib/server/db";
import { audit, guarded } from "@/lib/server/workspace";
import { jsonError, readJson } from "@/lib/server/http";
import { can, canSeeDocument, type Role } from "@/lib/permissions";
import { chunkText } from "@/lib/server/retrieval/chunking";
import { embedPending } from "@/lib/server/retrieval";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Shares an agent or automation with another workspace you belong to by copying it there.
 * The copy is independent (later edits do not travel), and you need the editor role or higher in the target.
 */
export const POST = guarded("write", async (request: NextRequest, ctx) => {
  const parsed = await readJson(request, z.object({ kind: z.enum(["agent", "automation", "folder"]), id: z.string().min(1).max(100), targetWorkspaceId: z.string().min(1).max(100) }));
  if (!parsed.ok) return parsed.response;
  const { kind, id, targetWorkspaceId } = parsed.data;
  if (targetWorkspaceId === ctx.workspaceId) return jsonError("Choose a different workspace.");
  const member = (await db.prepare("SELECT role FROM memberships WHERE user_id = ? AND workspace_id = ?").get(ctx.userId, targetWorkspaceId)) as { role: Role } | undefined;
  if (!member || !can(member.role, "write")) return jsonError("You need the editor role or higher in the other workspace to share into it.", 403);
  const target = (await db.prepare("SELECT name FROM workspaces WHERE id = ?").get(targetWorkspaceId)) as { name: string } | undefined;
  const now = new Date().toISOString(); const newId = randomUUID();
  const suffix = (name: string, taken: boolean) => (taken ? `${name} (shared)` : name).slice(0, 80);
  let name = "";
  if (kind === "folder") {
    // Copies the text of every document in the folder that the sharer may open. Documents already there (same name and folder) are skipped.
    const docs = (await db.prepare("SELECT name, mime_type as mimeType, content, access FROM documents WHERE workspace_id = ? AND folder = ? AND source = 'upload'").all(ctx.workspaceId, id)) as { name: string; mimeType: string; content: string; access: string }[];
    const visible = docs.filter(d => canSeeDocument(ctx.role, (d.access || "viewer") as never));
    if (!visible.length) return jsonError("That folder has no documents you can share.", 404);
    let copied = 0;
    await db.transaction(async tx => {
      for (const d of visible) {
        if (await tx.prepare("SELECT 1 FROM documents WHERE workspace_id = ? AND name = ? AND folder = ?").get(targetWorkspaceId, d.name, id)) continue;
        const docId = randomUUID();
        await tx.prepare("INSERT INTO documents (id, workspace_id, name, mime_type, size, content, source, access, folder, created_at) VALUES (?, ?, ?, ?, ?, ?, 'upload', ?, ?, ?)")
          .run(docId, targetWorkspaceId, d.name, d.mimeType, Buffer.byteLength(d.content), d.content, d.access, id, now);
        const parts = chunkText(d.content);
        for (let i = 0; i < parts.length; i++) await tx.prepare("INSERT INTO chunks (id, document_id, workspace_id, idx, text) VALUES (?, ?, ?, ?, ?)").run(`${docId}:${i}`, docId, targetWorkspaceId, i, parts[i]);
        copied++;
      }
    });
    await embedPending(targetWorkspaceId).catch(() => undefined);
    name = `${id} (${copied} document${copied === 1 ? "" : "s"})`;
    await audit(ctx, "folder.shared", name, `to ${target?.name || targetWorkspaceId}`);
    await audit({ workspaceId: targetWorkspaceId, userId: ctx.userId, userName: ctx.userName }, "folder.received", name, "shared from another workspace");
    return NextResponse.json({ id: newId, name, copied, workspace: target?.name || "" }, { status: 201 });
  }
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
