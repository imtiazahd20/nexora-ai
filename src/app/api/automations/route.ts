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
  z.object({ type: z.literal("ai"), name: z.string().trim().max(80).optional(), instruction: z.string().trim().min(3, "Tell the AI step what to do.").max(2000) }),
  z.object({ type: z.literal("approval"), name: z.string().trim().max(80).optional(), message: z.string().trim().min(3, "Write what the approver should check.").max(500) }),
  z.object({ type: z.literal("action"), name: z.string().trim().max(80).optional(), connector: z.string().min(1), action: z.string().min(1), params: z.record(z.string().max(4000)) })
]);

const schema = z.object({
  name: z.string().trim().min(2, "Name the automation.").max(80),
  description: z.string().trim().max(240).optional().default(""),
  steps: z.array(stepSchema).min(1, "Add at least one step.").max(8, "An automation can have up to 8 steps.")
});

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
  const problem = validateActions(parsed.data.steps);
  if (problem) return jsonError(problem);
  const id = randomUUID(); const now = new Date().toISOString();
  (await db.prepare("INSERT INTO automations (id, workspace_id, name, description, steps, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(id, ctx.workspaceId, parsed.data.name, parsed.data.description, JSON.stringify(parsed.data.steps), now, now));
  (await audit(ctx, "automation.created", parsed.data.name));
  return NextResponse.json({ id }, { status: 201 });
});

export const DELETE = guarded("write", async (request: NextRequest, ctx) => {
  const id = request.nextUrl.searchParams.get("id");
  if (!id) return jsonError("Automation id is required.");
  const r = (await db.prepare("DELETE FROM automations WHERE id = ? AND workspace_id = ?").run(id, ctx.workspaceId));
  if (!r.changes) return jsonError("Automation not found.", 404);
  (await audit(ctx, "automation.deleted", id));
  return NextResponse.json({ success: true });
});
