import "server-only";
import { randomUUID } from "node:crypto";
import db from "@/lib/server/db";
import { checkExpectations, runAgent, type RunCtx } from "@/lib/server/agent-runner";

export const MAX_TESTS = 8;
export type AgentTest = { id: string; agentId: string; prompt: string; expect: string; lastStatus: string; lastRunAt: string | null };
export type TestResult = { id: string; pass: boolean; missing: string[]; ms: number; error?: string; runId?: string };

export async function listTests(workspaceId: string, agentId: string): Promise<AgentTest[]> {
  return (await db.prepare("SELECT id, agent_id as agentId, prompt, expect, last_status as lastStatus, last_run_at as lastRunAt FROM agent_tests WHERE workspace_id = ? AND agent_id = ? ORDER BY created_at").all(workspaceId, agentId)) as AgentTest[];
}

export async function addTest(workspaceId: string, agentId: string, prompt: string, expect: string): Promise<string | null> {
  const agent = await db.prepare("SELECT 1 FROM agents WHERE id = ? AND workspace_id = ?").get(agentId, workspaceId);
  if (!agent) return null;
  const n = (await db.prepare("SELECT COUNT(*) as n FROM agent_tests WHERE agent_id = ? AND workspace_id = ?").get(agentId, workspaceId)) as { n: number | string };
  if (Number(n.n) >= MAX_TESTS) return null;
  const id = randomUUID();
  await db.prepare("INSERT INTO agent_tests (id, agent_id, workspace_id, prompt, expect, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(id, agentId, workspaceId, prompt, expect, new Date().toISOString());
  return id;
}

export async function removeTest(workspaceId: string, id: string) {
  await db.prepare("DELETE FROM agent_tests WHERE id = ? AND workspace_id = ?").run(id, workspaceId);
}

/** Runs every saved test case for an agent and records pass/fail. Each run is a normal, traced agent run. */
export async function runTests(ctx: RunCtx, agentId: string): Promise<TestResult[]> {
  const tests = await listTests(ctx.workspaceId, agentId);
  const results: TestResult[] = [];
  for (const t of tests) {
    const start = Date.now();
    try {
      const run = await runAgent(ctx, agentId, t.prompt, { test: true });
      const { pass, missing } = checkExpectations(run.output, t.expect);
      results.push({ id: t.id, pass, missing, ms: Date.now() - start, runId: run.id });
    } catch (e) {
      results.push({ id: t.id, pass: false, missing: [], ms: Date.now() - start, error: e instanceof Error ? e.message : "Run failed." });
    }
    const last = results[results.length - 1];
    await db.prepare("UPDATE agent_tests SET last_status = ?, last_run_at = ? WHERE id = ?").run(last.pass ? "pass" : "fail", new Date().toISOString(), t.id);
  }
  return results;
}
