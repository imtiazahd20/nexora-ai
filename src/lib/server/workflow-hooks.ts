import "server-only";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import db from "@/lib/server/db";
import { HttpError } from "@/lib/server/http";
import { findTemplate, runWorkflow } from "@/lib/server/workflows";
import { audit } from "@/lib/server/workspace";
import { dlpGate } from "@/lib/server/guardrails";
import { getSettings } from "@/lib/server/settings";
import type { Role } from "@/lib/permissions";

/** A private web address that starts a workflow when another tool calls it. Only a hash of the secret is stored. */
export const MAX_HOOKS = 5;
export const MAX_CALLS_PER_HOUR = 20;
export const MAX_HOOK_INPUT = 5000;

export type Hook = { id: string; workflowKey: string; workflowName: string; createdByName: string; lastRunAt: string | null; lastStatus: string; createdAt: string };
const sha = (t: string) => createHash("sha256").update(t).digest("hex");

export async function listHooks(workspaceId: string): Promise<Hook[]> {
  return (await db.prepare("SELECT id, workflow_key as workflowKey, workflow_name as workflowName, created_by_name as createdByName, last_run_at as lastRunAt, last_status as lastStatus, created_at as createdAt FROM workflow_hooks WHERE workspace_id = ? ORDER BY created_at").all(workspaceId)) as Hook[];
}

export async function createHook(ctx: { workspaceId: string; userId: string; userName: string }, workflowKey: string) {
  const template = await findTemplate(ctx.workspaceId, workflowKey);
  if (!template) throw new HttpError("Choose a workflow that exists.", 404);
  const n = ((await db.prepare("SELECT COUNT(*) as n FROM workflow_hooks WHERE workspace_id = ?").get(ctx.workspaceId)) as { n: number | string }).n;
  if (Number(n) >= MAX_HOOKS) throw new HttpError(`A workspace can have at most ${MAX_HOOKS} webhook links. Remove one first.`, 409);
  const token = randomBytes(32).toString("hex");
  const id = randomUUID();
  await db.prepare("INSERT INTO workflow_hooks (id, workspace_id, workflow_key, workflow_name, token_hash, created_by, created_by_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(id, ctx.workspaceId, workflowKey, template.name, sha(token), ctx.userId, ctx.userName, new Date().toISOString());
  return { id, token, workflowName: template.name };
}

export async function removeHook(ctx: { workspaceId: string; userId: string; role: Role }, id: string) {
  const row = (await db.prepare("SELECT created_by as createdBy, workflow_name as name FROM workflow_hooks WHERE id = ? AND workspace_id = ?").get(id, ctx.workspaceId)) as { createdBy: string; name: string } | undefined;
  if (!row) throw new HttpError("Webhook link not found.", 404);
  if (row.createdBy !== ctx.userId && ctx.role !== "admin") throw new HttpError("Only the person who made this link, or an admin, can remove it.", 403);
  await db.prepare("DELETE FROM workflow_hooks WHERE id = ? AND workspace_id = ?").run(id, ctx.workspaceId);
  return row.name;
}

/** Called by the public endpoint. Runs the workflow as the link's creator, using their CURRENT role. */
export async function fireHook(token: string, input: string) {
  if (!/^[0-9a-f]{64}$/.test(token)) throw new HttpError("Unknown webhook link.", 404);
  const hook = (await db.prepare("SELECT id, workspace_id as workspaceId, workflow_key as workflowKey, workflow_name as workflowName, created_by as createdBy, window_start as windowStart, window_count as windowCount FROM workflow_hooks WHERE token_hash = ?").get(sha(token))) as
    { id: string; workspaceId: string; workflowKey: string; workflowName: string; createdBy: string; windowStart: string | null; windowCount: number } | undefined;
  if (!hook) throw new HttpError("Unknown webhook link.", 404);
  const text = input.trim();
  if (!text) throw new HttpError("Send some text for the workflow to use (JSON {\"input\": \"...\"} or plain text).", 400);
  if (text.length > MAX_HOOK_INPUT) throw new HttpError(`Input is too long (${MAX_HOOK_INPUT} characters max).`, 413);

  const now = Date.now();
  const fresh = !hook.windowStart || now - Date.parse(hook.windowStart) > 3_600_000;
  const count = fresh ? 0 : Number(hook.windowCount);
  if (count >= MAX_CALLS_PER_HOUR) throw new HttpError("This link has been used too often. Try again in an hour.", 429);
  await db.prepare("UPDATE workflow_hooks SET window_start = ?, window_count = ? WHERE id = ?").run(fresh ? new Date(now).toISOString() : hook.windowStart, count + 1, hook.id);

  const who = (await db.prepare("SELECT u.name as userName, m.role as role FROM users u JOIN memberships m ON m.user_id = u.id WHERE u.id = ? AND m.workspace_id = ? AND u.active = 1").get(hook.createdBy, hook.workspaceId)) as { userName: string; role: Role } | undefined;
  if (!who || who.role === "viewer") throw new HttpError("The person who made this link no longer has access to run workflows.", 403);
  const ctx = { workspaceId: hook.workspaceId, userId: hook.createdBy, userName: who.userName, role: who.role };
  let status: string;
  try {
    await dlpGate(ctx, (await getSettings(hook.workspaceId)).dlpMode, [text], "the webhook input");
    const { failure, ...run } = await runWorkflow(ctx, hook.workflowKey, text);
    await audit(ctx, "workflow.webhook_run", hook.workflowName, run.status);
    status = failure ? "failed" : String(run.status);
    await db.prepare("UPDATE workflow_hooks SET last_run_at = ?, last_status = ? WHERE id = ?").run(new Date().toISOString(), status, hook.id);
    return { runId: run.id, workflow: hook.workflowName, status, output: failure ? "" : String(run.output || "").slice(0, 4000) };
  } catch (e) {
    status = `failed: ${e instanceof Error ? e.message.slice(0, 100) : "error"}`;
    await db.prepare("UPDATE workflow_hooks SET last_run_at = ?, last_status = ? WHERE id = ?").run(new Date().toISOString(), status, hook.id);
    throw e;
  }
}
