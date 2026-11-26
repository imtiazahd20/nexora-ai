import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import db from "@/lib/server/db";
import { audit, guarded } from "@/lib/server/workspace";
import { jsonError, readJson } from "@/lib/server/http";
import { canSeeDocument } from "@/lib/permissions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const agentFields = {
  name: z.string({ required_error: "Agent name is required." }).trim().min(1, "Agent name is required.").max(80, "Agent name must be 80 characters or fewer."),
  description: z.string().trim().max(240, "Description must be 240 characters or fewer.").optional().default(""),
  instructions: z.string({ required_error: "Agent instructions are required." }).trim().min(1, "Agent instructions are required.").max(6000, "Instructions must be 6,000 characters or fewer."),
  useKnowledge: z.boolean().optional().default(true),
  useTools: z.boolean().optional().default(false),
  access: z.enum(["viewer", "editor", "admin"]).optional(),
  status: z.enum(["draft", "active", "retired"]).optional()
};
const createSchema = z.object(agentFields);
const updateSchema = z.object({ id: z.string().trim().min(1, "Agent id is required."), ...agentFields });

export const GET = guarded("read", async (_request: NextRequest, ctx) => {
  const { workspaceId } = ctx;
  const rows = (await db.prepare(
    `SELECT a.id, a.name, a.description, a.instructions, a.use_knowledge as useKnowledge, a.use_tools as useTools, a.access, a.status, a.created_at as createdAt, a.updated_at as updatedAt,
            (SELECT COUNT(*) FROM agent_runs r WHERE r.agent_id = a.id) as runs
       FROM agents a WHERE a.workspace_id = ? ORDER BY a.updated_at DESC`
  ).all(workspaceId)) as Record<string, unknown>[];
  // Draft agents are only visible to editors and admins while they are being tested.
  // "Who can use it": agents limited to editors or admins are hidden from lower roles.
  return NextResponse.json(rows.filter(r => canSeeDocument(ctx.role, String(r.access || "viewer")) && (r.status !== "draft" || canSeeDocument(ctx.role, "editor"))).map(r => ({ ...r, useKnowledge: Boolean(r.useKnowledge), useTools: Boolean(r.useTools) })));
});

export const POST = guarded("write", async (request: NextRequest, ctx) => {
  const { workspaceId } = ctx;
  const parsed = await readJson(request, createSchema);
  if (!parsed.ok) return parsed.response;
  const { name, description, instructions, useKnowledge, useTools } = parsed.data;
  const access = parsed.data.access || "viewer";
  const id = randomUUID();
  const now = new Date().toISOString();
  (await db.prepare("INSERT INTO agents (id, workspace_id, name, description, instructions, icon, use_knowledge, use_tools, access, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'bot', ?, ?, ?, ?, ?, ?)")
    .run(id, workspaceId, name, description, instructions, useKnowledge ? 1 : 0, useTools ? 1 : 0, access, parsed.data.status || "active", now, now));
  (await audit(ctx, "agent.created", name));
  return NextResponse.json({ id, name, description, instructions, useKnowledge, useTools, access, status: parsed.data.status || "active", createdAt: now, updatedAt: now, runs: 0 }, { status: 201 });
});

export const PUT = guarded("write", async (request: NextRequest, ctx) => {
  const { workspaceId } = ctx;
  const parsed = await readJson(request, updateSchema);
  if (!parsed.ok) return parsed.response;
  const { id, name, description, instructions, useKnowledge, useTools } = parsed.data;
  const result = (await db.prepare("UPDATE agents SET name = ?, description = ?, instructions = ?, use_knowledge = ?, use_tools = ?, access = COALESCE(?, access), status = COALESCE(?, status), updated_at = ? WHERE id = ? AND workspace_id = ?")
    .run(name, description, instructions, useKnowledge ? 1 : 0, useTools ? 1 : 0, parsed.data.access ?? null, parsed.data.status ?? null, new Date().toISOString(), id, workspaceId));
  if (!result.changes) return jsonError("Agent not found.", 404);
  (await audit(ctx, "agent.updated", name));
  return NextResponse.json({ success: true });
});

export const DELETE = guarded("write", async (request: NextRequest, ctx) => {
  const { workspaceId } = ctx;
  const id = request.nextUrl.searchParams.get("id");
  if (!id) return jsonError("Agent id is required.");
  const result = (await db.prepare("DELETE FROM agents WHERE id = ? AND workspace_id = ?").run(id, workspaceId));
  if (!result.changes) return jsonError("Agent not found.", 404);
  (await audit(ctx, "agent.deleted", id));
  return NextResponse.json({ success: true });
});
