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
  const one = (sql: string, ...params: unknown[]) => (db.prepare(sql).get(workspaceId, ...params) as { count: number }).count;
  const ws = db.prepare("SELECT name FROM workspaces WHERE id = ?").get(workspaceId) as { name: string } | undefined;
  return NextResponse.json({
    workspace: ws?.name || "Workspace",
    documents: one(`SELECT COUNT(*) as count FROM documents WHERE workspace_id = ? AND access IN (${inList})`, ...allowed),
    chunks: one(`SELECT COUNT(*) as count FROM chunks c JOIN documents d ON d.id = c.document_id WHERE c.workspace_id = ? AND d.access IN (${inList})`, ...allowed),
    agents: one("SELECT COUNT(*) as count FROM agents WHERE workspace_id = ?"),
    agentRuns: one("SELECT COUNT(*) as count FROM agent_runs WHERE workspace_id = ?"),
    workflows: one("SELECT COUNT(*) as count FROM workflow_runs WHERE workspace_id = ?"),
    teamRuns: one("SELECT COUNT(*) as count FROM orchestration_runs WHERE workspace_id = ?"),
    connections: one("SELECT COUNT(*) as count FROM connections WHERE workspace_id = ? AND status = 'connected'"),
    pendingApprovals: one("SELECT COUNT(*) as count FROM approvals WHERE workspace_id = ? AND status = 'pending'"),
    conversations: (db.prepare("SELECT COUNT(*) as count FROM conversations WHERE workspace_id = ? AND (user_id = ? OR user_id IS NULL)").get(workspaceId, ctx.userId) as { count: number }).count,
    latestDocs: db.prepare(`SELECT id, name, created_at as createdAt FROM documents WHERE workspace_id = ? AND access IN (${inList}) ORDER BY created_at DESC LIMIT 5`).all(workspaceId, ...allowed),
    latestRuns: db.prepare("SELECT id, workflow_name as name, status, created_at as createdAt FROM workflow_runs WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 5").all(workspaceId),
    ai: aiStatus(),
    search: searchStatus(workspaceId)
  });
});
