import "server-only";
import { randomUUID } from "node:crypto";
import db from "@/lib/server/db";

/** Approval inbox storage. Every consequential action (e.g. "create a Jira issue") waits here for a human. */
export type ApprovalRow = {
  id: string; kind: string; title: string; summary: string; payload: Record<string, unknown>;
  status: "pending" | "approved" | "rejected"; sourceType: string; sourceId: string;
  requestedByName: string | null; decidedByName: string | null; decisionNote: string; createdAt: string; decidedAt: string | null;
};

export async function createApproval(a: { workspaceId: string; kind: string; title: string; summary: string; payload: unknown; sourceType: string; sourceId: string; requestedBy: string | null }) {
  const id = randomUUID();
  (await db.prepare("INSERT INTO approvals (id, workspace_id, kind, title, summary, payload, status, source_type, source_id, requested_by, created_at) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)")
    .run(id, a.workspaceId, a.kind, a.title.slice(0, 200), a.summary, JSON.stringify(a.payload), a.sourceType, a.sourceId, a.requestedBy, new Date().toISOString()));
  return { id };
}

export async function listApprovals(workspaceId: string): Promise<ApprovalRow[]> {
  const rows = (await db.prepare(
    `SELECT a.id, a.kind, a.title, a.summary, a.payload, a.status, a.source_type as sourceType, a.source_id as sourceId,
            ru.name as requestedByName, du.name as decidedByName, a.decision_note as decisionNote, a.created_at as createdAt, a.decided_at as decidedAt
       FROM approvals a LEFT JOIN users ru ON ru.id = a.requested_by LEFT JOIN users du ON du.id = a.decided_by
      WHERE a.workspace_id = ? ORDER BY (a.status = 'pending') DESC, a.created_at DESC LIMIT 100`
  ).all(workspaceId)) as (Omit<ApprovalRow, "payload"> & { payload: string })[];
  return rows.map(r => ({ ...r, payload: JSON.parse(r.payload) }));
}

export async function getApproval(workspaceId: string, id: string) {
  const row = (await db.prepare("SELECT id, kind, title, payload, status, source_type as sourceType, source_id as sourceId FROM approvals WHERE id = ? AND workspace_id = ?").get(id, workspaceId)) as
    { id: string; kind: string; title: string; payload: string; status: string; sourceType: string; sourceId: string } | undefined;
  return row ? { ...row, payload: JSON.parse(row.payload) as Record<string, unknown> } : undefined;
}
