import { NextRequest, NextResponse } from "next/server";
import db from "@/lib/server/db";
import { aiStatus } from "@/lib/server/config";
import { guarded } from "@/lib/server/workspace";
import { searchStatus } from "@/lib/server/retrieval";
import { ROLES, ROLE_RANK } from "@/lib/permissions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = guarded("read", async (_request, ctx) => {
  const { workspaceId } = ctx;
  const allowed = ROLES.filter(r => ROLE_RANK[r] <= ROLE_RANK[ctx.role]);
  const inList = allowed.map(() => "?").join(",");
  const one = async (sql: string, ...params: unknown[]) => ((await db.prepare(sql).get(workspaceId, ...params)) as { count: number }).count;
  const ws = (await db.prepare("SELECT name FROM workspaces WHERE id = ?").get(workspaceId)) as { name: string } | undefined;
  const since = new Date(Date.now() - 31 * 86_400_000).toISOString();
  const times = async (sql: string, ...params: unknown[]) => ((await db.prepare(sql).all(workspaceId, since, ...params)) as { t: string }[]).map(r => r.t);
  const usage = {
    days: 30,
    chats: await times("SELECT m.created_at as t FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.workspace_id = ? AND m.created_at >= ? AND m.role = 'user' ORDER BY m.created_at DESC LIMIT 5000"),
    agentRuns: await times("SELECT created_at as t FROM agent_runs WHERE workspace_id = ? AND created_at >= ? ORDER BY created_at DESC LIMIT 5000"),
    teamRuns: await times("SELECT created_at as t FROM orchestration_runs WHERE workspace_id = ? AND created_at >= ? ORDER BY created_at DESC LIMIT 5000"),
    workflowRuns: await times("SELECT created_at as t FROM workflow_runs WHERE workspace_id = ? AND created_at >= ? ORDER BY created_at DESC LIMIT 5000"),
    uploads: await times(`SELECT created_at as t FROM documents WHERE workspace_id = ? AND created_at >= ? AND access IN (${inList}) ORDER BY created_at DESC LIMIT 5000`, ...allowed)
  };
  return NextResponse.json({
    usage,
    workspace: ws?.name || "Workspace",
    documents: await one(`SELECT COUNT(*) as count FROM documents WHERE workspace_id = ? AND access IN (${inList})`, ...allowed),
    chunks: await one(`SELECT COUNT(*) as count FROM chunks c JOIN documents d ON d.id = c.document_id WHERE c.workspace_id = ? AND d.access IN (${inList})`, ...allowed),
    agents: await one("SELECT COUNT(*) as count FROM agents WHERE workspace_id = ?"),
    agentRuns: await one("SELECT COUNT(*) as count FROM agent_runs WHERE workspace_id = ?"),
    workflows: await one("SELECT COUNT(*) as count FROM workflow_runs WHERE workspace_id = ?"),
    teamRuns: await one("SELECT COUNT(*) as count FROM orchestration_runs WHERE workspace_id = ?"),
    connections: await one("SELECT COUNT(*) as count FROM connections WHERE workspace_id = ? AND status = 'connected'"),
    pendingApprovals: await one("SELECT COUNT(*) as count FROM approvals WHERE workspace_id = ? AND status = 'pending'"),
    conversations: ((await db.prepare("SELECT COUNT(*) as count FROM conversations WHERE workspace_id = ? AND (user_id = ? OR user_id IS NULL)").get(workspaceId, ctx.userId)) as { count: number }).count,
    latestDocs: (await db.prepare(`SELECT id, name, created_at as createdAt FROM documents WHERE workspace_id = ? AND access IN (${inList}) ORDER BY created_at DESC LIMIT 5`).all(workspaceId, ...allowed)),
    latestRuns: (await db.prepare("SELECT id, workflow_name as name, status, created_at as createdAt FROM workflow_runs WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 5").all(workspaceId)),
    ai: aiStatus(),
    search: (await searchStatus(workspaceId))
  });
});
