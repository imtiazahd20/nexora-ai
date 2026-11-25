import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import db from "@/lib/server/db";
import { AGENT_PACKS } from "@/lib/server/seed";
import { audit, guarded } from "@/lib/server/workspace";
import { jsonError, readJson } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = guarded("read", async (_request: NextRequest, ctx) => {
  const names = new Set(((await db.prepare("SELECT name FROM agents WHERE workspace_id = ?").all(ctx.workspaceId)) as { name: string }[]).map(r => r.name));
  return NextResponse.json(AGENT_PACKS.map(p => ({
    id: p.id, name: p.name, description: p.description,
    agents: p.agents.map(a => ({ name: a.name, description: a.description, installed: names.has(a.name) }))
  })));
});

/** Installs every agent of a department pack that the workspace does not have yet. */
export const POST = guarded("write", async (request: NextRequest, ctx) => {
  const parsed = await readJson(request, z.object({ id: z.string().trim().min(1) }));
  if (!parsed.ok) return parsed.response;
  const pack = AGENT_PACKS.find(p => p.id === parsed.data.id);
  if (!pack) return jsonError("Pack not found.", 404);
  const names = new Set(((await db.prepare("SELECT name FROM agents WHERE workspace_id = ?").all(ctx.workspaceId)) as { name: string }[]).map(r => r.name));
  const fresh = pack.agents.filter(a => !names.has(a.name));
  const now = new Date().toISOString();
  await db.transaction(async tx => {
    for (const a of fresh) {
      await tx.prepare("INSERT INTO agents (id, workspace_id, name, description, instructions, icon, use_knowledge, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'bot', 1, ?, ?)")
        .run(randomUUID(), ctx.workspaceId, a.name, a.description, a.instructions, now, now);
    }
  });
  if (fresh.length) await audit(ctx, "agent.pack_installed", pack.name, `${fresh.length} agents`);
  return NextResponse.json({ installed: fresh.length, skipped: pack.agents.length - fresh.length });
});
