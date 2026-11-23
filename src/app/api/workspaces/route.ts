import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import db from "@/lib/server/db";
import { audit, guarded } from "@/lib/server/workspace";
import { ensureStarterAgents } from "@/lib/server/seed";
import { readJson } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Creates a new, completely separate workspace (its own documents, agents, runs). The creator becomes its admin. */
export const POST = guarded("manage", async (request: NextRequest, ctx) => {
  const parsed = await readJson(request, z.object({ name: z.string().trim().min(2, "Name the workspace (2+ characters).").max(60) }));
  if (!parsed.ok) return parsed.response;
  const id = randomUUID();
  await db.transaction(async tx => {
    (await tx.prepare("INSERT INTO workspaces (id, name, created_at) VALUES (?, ?, ?)").run(id, parsed.data.name, new Date().toISOString()));
    (await tx.prepare("INSERT INTO memberships (user_id, workspace_id, role) VALUES (?, ?, 'admin')").run(ctx.userId, id));
  });
  await ensureStarterAgents(id);
  await audit({ ...ctx, workspaceId: id }, "workspace.created", parsed.data.name);
  return NextResponse.json({ id, name: parsed.data.name }, { status: 201 });
});
