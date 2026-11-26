import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import db from "@/lib/server/db";
import { getDriver } from "@/lib/server/connectors";
import { audit, guarded } from "@/lib/server/workspace";
import { jsonError, readJson } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const stepSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("retrieve"), name: z.string().trim().max(80).optional() }),
  z.object({ type: z.literal("ai"), name: z.string().trim().max(80).optional(), instruction: z.string().trim().min(3, "Tell the AI step what to do.").max(2000), retries: z.number().int().min(0).max(3).optional() }),
  z.object({ type: z.literal("condition"), name: z.string().trim().max(80).optional(), field: z.enum(["input", "last"]), operator: z.enum(["contains", "not_contains", "is_empty", "not_empty"]), value: z.string().trim().max(200).optional(), otherwise: z.enum(["skip", "stop"]), skip: z.number().int().min(1).max(7).optional() }),
  z.object({ type: z.literal("approval"), name: z.string().trim().max(80).optional(), message: z.string().trim().min(3, "Write what the approver should check.").max(500) }),
  z.object({ type: z.literal("action"), name: z.string().trim().max(80).optional(), connector: z.string().min(1), action: z.string().min(1), params: z.record(z.string().max(4000)) })
]);

const schema = z.object({
  name: z.string().trim().min(2, "Name the automation.").max(80),
  description: z.string().trim().max(240).optional().default(""),
  steps: z.array(stepSchema).min(1, "Add at least one step.").max(12, "An automation can have up to 12 steps."),
  access: z.enum(["viewer", "editor", "admin"]).optional()
});

function validateConditions(steps: z.infer<typeof schema>["steps"]) {
  for (const [i, s] of steps.entries()) {
    if (s.type !== "condition") continue;
    if ((s.operator === "contains" || s.operator === "not_contains") && !(s.value || "").trim()) return `Step ${i + 1}: type the text the condition looks for.`;
    if (i === steps.length - 1) return `Step ${i + 1}: a condition needs at least one step after it.`;
  }
  return "";
}

function validateActions(steps: z.infer<typeof schema>["steps"]) {
  for (const s of steps) {
    if (s.type !== "action") continue;
    const spec = getDriver(s.connector)?.actions.find(a => a.id === s.action);
    if (!spec) return `The action "${s.connector}.${s.action}" does not exist.`;
    const missing = spec.fields.filter(f => !String(s.params[f.name] || "").trim());
    if (missing.length) return `Fill in ${missing.map(m => m.label).join(", ")} for the ${spec.label} step.`;
  }
  return "";
}

export const POST = guarded("write", async (request: NextRequest, ctx) => {
  const parsed = await readJson(request, schema);
  if (!parsed.ok) return parsed.response;
  const problem = validateActions(parsed.data.steps) || validateConditions(parsed.data.steps);
  if (problem) return jsonError(problem);
  const id = randomUUID(); const now = new Date().toISOString();
  (await db.prepare("INSERT INTO automations (id, workspace_id, name, description, steps, access, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(id, ctx.workspaceId, parsed.data.name, parsed.data.description, JSON.stringify(parsed.data.steps), parsed.data.access || "viewer", now, now));
  (await audit(ctx, "automation.created", parsed.data.name));
  return NextResponse.json({ id }, { status: 201 });
});

/** Edits an automation. The previous version is kept so it can be restored; `restoreVersion` brings an old one back as a new version. */
export const PUT = guarded("write", async (request: NextRequest, ctx) => {
  const parsed = await readJson(request, z.object({ id: z.string().min(1).max(100), restoreVersion: z.number().int().min(1).optional() }).and(schema.partial()));
  if (!parsed.ok) return parsed.response;
  const cur = (await db.prepare("SELECT name, description, steps, version, access FROM automations WHERE id = ? AND workspace_id = ?").get(parsed.data.id, ctx.workspaceId)) as { name: string; description: string; steps: string; version: number; access: string } | undefined;
  if (!cur) return jsonError("Automation not found.", 404);
  let next = { name: parsed.data.name ?? cur.name, description: parsed.data.description ?? cur.description, steps: parsed.data.steps ?? JSON.parse(cur.steps), access: parsed.data.access ?? cur.access };
  if (parsed.data.restoreVersion) {
    const old = (await db.prepare("SELECT name, description, steps FROM automation_versions WHERE automation_id = ? AND workspace_id = ? AND version = ?").get(parsed.data.id, ctx.workspaceId, parsed.data.restoreVersion)) as { name: string; description: string; steps: string } | undefined;
    if (!old) return jsonError("That version was not found.", 404);
    next = { name: old.name, description: old.description, steps: JSON.parse(old.steps), access: cur.access };
  }
  const problem = validateActions(next.steps) || validateConditions(next.steps);
  if (problem) return jsonError(problem);
  const now = new Date().toISOString();
  await db.prepare("INSERT INTO automation_versions (id, workspace_id, automation_id, version, name, description, steps, saved_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(randomUUID(), ctx.workspaceId, parsed.data.id, Number(cur.version) || 1, cur.name, cur.description, cur.steps, ctx.userName, now);
  const version = (Number(cur.version) || 1) + 1;
  await db.prepare("UPDATE automations SET name = ?, description = ?, steps = ?, access = ?, version = ?, updated_at = ? WHERE id = ? AND workspace_id = ?")
    .run(next.name, next.description, JSON.stringify(next.steps), next.access, version, now, parsed.data.id, ctx.workspaceId);
  await audit(ctx, parsed.data.restoreVersion ? "automation.restored" : "automation.updated", next.name, `v${version}`);
  return NextResponse.json({ id: parsed.data.id, version });
});

/** Version history of one automation (newest first). */
export const GET = guarded("write", async (request: NextRequest, ctx) => {
  const id = request.nextUrl.searchParams.get("id");
  if (!id) return jsonError("Automation id is required.");
  const versions = await db.prepare("SELECT version, name, saved_by as savedBy, created_at as createdAt FROM automation_versions WHERE automation_id = ? AND workspace_id = ? ORDER BY version DESC").all(id, ctx.workspaceId);
  return NextResponse.json({ versions });
});

export const DELETE = guarded("write", async (request: NextRequest, ctx) => {
  const id = request.nextUrl.searchParams.get("id");
  if (!id) return jsonError("Automation id is required.");
  const r = (await db.prepare("DELETE FROM automations WHERE id = ? AND workspace_id = ?").run(id, ctx.workspaceId));
  if (!r.changes) return jsonError("Automation not found.", 404);
  (await audit(ctx, "automation.deleted", id));
  return NextResponse.json({ success: true });
});
