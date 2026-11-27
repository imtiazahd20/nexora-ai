import "server-only";
import { randomUUID } from "node:crypto";
import db from "@/lib/server/db";
import { HttpError } from "@/lib/server/http";
import { findTemplate, runWorkflow } from "@/lib/server/workflows";
import { audit } from "@/lib/server/workspace";
import type { Role } from "@/lib/permissions";

/** Workflows that run by themselves once a day (online: the daily job; it needs CRON_SECRET to be switched on). */
export const MAX_SCHEDULES = 5;

export type Schedule = { id: string; workflowKey: string; workflowName: string; input: string; createdByName: string; lastRunAt: string | null; lastStatus: string; createdAt: string };

export async function listSchedules(workspaceId: string): Promise<Schedule[]> {
  return (await db.prepare(
    "SELECT id, workflow_key as workflowKey, workflow_name as workflowName, input, created_by_name as createdByName, last_run_at as lastRunAt, last_status as lastStatus, created_at as createdAt FROM workflow_schedules WHERE workspace_id = ? ORDER BY created_at"
  ).all(workspaceId)) as Schedule[];
}

export async function addSchedule(ctx: { workspaceId: string; userId: string; userName: string; role: Role }, workflowKey: string, input: string) {
  const template = await findTemplate(ctx.workspaceId, workflowKey);
  if (!template) throw new HttpError("Choose a workflow that exists.", 404);
  const count = ((await db.prepare("SELECT COUNT(*) as n FROM workflow_schedules WHERE workspace_id = ?").get(ctx.workspaceId)) as { n: number | string }).n;
  if (Number(count) >= MAX_SCHEDULES) throw new HttpError(`A workspace can have at most ${MAX_SCHEDULES} daily schedules. Remove one first.`, 409);
  const id = randomUUID();
  await db.prepare("INSERT INTO workflow_schedules (id, workspace_id, workflow_key, workflow_name, input, created_by, created_by_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(id, ctx.workspaceId, workflowKey, template.name, input, ctx.userId, ctx.userName, new Date().toISOString());
  return { id, workflowName: template.name };
}

export async function removeSchedule(ctx: { workspaceId: string; userId: string; role: Role }, id: string) {
  const row = (await db.prepare("SELECT created_by as createdBy, workflow_name as name FROM workflow_schedules WHERE id = ? AND workspace_id = ?").get(id, ctx.workspaceId)) as { createdBy: string; name: string } | undefined;
  if (!row) throw new HttpError("Schedule not found.", 404);
  if (row.createdBy !== ctx.userId && ctx.role !== "admin") throw new HttpError("Only the person who set this up, or an admin, can remove it.", 403);
  await db.prepare("DELETE FROM workflow_schedules WHERE id = ? AND workspace_id = ?").run(id, ctx.workspaceId);
  return row.name;
}

/**
 * Runs every schedule once, using the creator's CURRENT role (so removing someone's access also stops their schedules).
 * Workflows still pause at approval steps, so nothing is sent to a connected tool without a human decision.
 */
export async function runDueSchedules(budgetMs = 40_000) {
  const started = Date.now();
  const rows = (await db.prepare("SELECT id, workspace_id as workspaceId, workflow_key as workflowKey, workflow_name as workflowName, input, created_by as createdBy FROM workflow_schedules ORDER BY created_at").all()) as
    { id: string; workspaceId: string; workflowKey: string; workflowName: string; input: string; createdBy: string }[];
  const results: { id: string; workflow: string; status: string }[] = [];
  for (const r of rows) {
    if (Date.now() - started > budgetMs) { results.push({ id: r.id, workflow: r.workflowName, status: "skipped: out of time, will run tomorrow" }); continue; }
    let status: string;
    try {
      const who = (await db.prepare("SELECT u.name as userName, m.role as role FROM users u JOIN memberships m ON m.user_id = u.id WHERE u.id = ? AND m.workspace_id = ? AND u.active = 1").get(r.createdBy, r.workspaceId)) as { userName: string; role: Role } | undefined;
      if (!who || who.role === "viewer") status = "skipped: the person who set this up no longer has access to run it";
      else {
        const ctx = { workspaceId: r.workspaceId, userId: r.createdBy, userName: who.userName, role: who.role };
        const { failure, ...run } = await runWorkflow(ctx, r.workflowKey, r.input);
        await audit(ctx, "workflow.scheduled_run", r.workflowName, run.status);
        status = failure ? "failed" : run.status;
      }
    } catch (e) { status = `failed: ${e instanceof Error ? e.message.slice(0, 120) : "error"}`; }
    await db.prepare("UPDATE workflow_schedules SET last_run_at = ?, last_status = ? WHERE id = ?").run(new Date().toISOString(), status, r.id);
    results.push({ id: r.id, workflow: r.workflowName, status });
  }
  return results;
}
