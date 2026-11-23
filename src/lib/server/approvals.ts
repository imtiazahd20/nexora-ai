import "server-only";
import db from "@/lib/server/db";
import { getApproval } from "@/lib/server/approvals-store";
import { executeAction } from "@/lib/server/connectors/service";
import { resumeRun } from "@/lib/server/workflows";
import { audit, type RequestContext } from "@/lib/server/workspace";
import { HttpError } from "@/lib/server/http";

/** Records an admin's decision. Approving a connector action runs it; approving a workflow step lets the run continue. */
export async function decide(ctx: RequestContext, id: string, decision: "approve" | "reject", note: string) {
  const approval = (await getApproval(ctx.workspaceId, id));
  if (!approval) throw new HttpError("Approval not found.", 404);
  if (approval.status !== "pending") throw new HttpError("This request was already decided.", 409);
  const payload = approval.payload as { connectorId?: string; actionId?: string; params?: Record<string, string>; runId?: string; stepIndex?: number };
  let detail = decision === "approve" ? "Approved" : "Rejected";
  let message = "";

  if (decision === "approve" && approval.kind === "connector_action") {
    try {
      const result = await executeAction(ctx, { connectorId: payload.connectorId!, actionId: payload.actionId!, params: payload.params || {}, approvalId: id });
      detail = `Approved by ${ctx.userName}. ${result.id} (${result.mode} mode — nothing was sent to a real system)`;
      message = detail;
    } catch (e) {
      // Leave the request pending so it can be fixed (for example by connecting the tool) and retried.
      if (e instanceof HttpError) throw e;
      throw new HttpError("The action failed. The request is still waiting; try again.", 502);
    }
  }
  (await db.prepare("UPDATE approvals SET status = ?, decided_by = ?, decision_note = ?, decided_at = ? WHERE id = ?")
    .run(decision === "approve" ? "approved" : "rejected", ctx.userId, note, new Date().toISOString(), id));
  (await audit(ctx, decision === "approve" ? "approval.approved" : "approval.rejected", approval.title, note));

  let resumed: string | undefined;
  if (approval.sourceType === "workflow_run" && payload.runId !== undefined && payload.stepIndex !== undefined) {
    const r = await resumeRun(ctx, payload.runId, payload.stepIndex, {
      approved: decision === "approve",
      detail: decision === "approve" ? (message || `Approved by ${ctx.userName}`) : `Rejected by ${ctx.userName}${note ? `: ${note}` : ""}`
    });
    resumed = r?.status;
  }
  return { status: decision === "approve" ? "approved" : "rejected", detail, resumed };
}

export async function pendingCount(workspaceId: string) {
  return ((await db.prepare("SELECT COUNT(*) as c FROM approvals WHERE workspace_id = ? AND status = 'pending'").get(workspaceId)) as { c: number }).c;
}
