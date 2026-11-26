import "server-only";
import db from "@/lib/server/db";

export type ProcessStat = {
  name: string; runs: number; completed: number; failed: number; waiting: number; completionRate: number;
  avgSeconds: number | null; slowestStep: { name: string; avgSeconds: number } | null; stopsAt: { name: string; count: number } | null;
};

type Row = { workflow_name: string; status: string; steps: string; duration_ms: number | null };
type Step = { name: string; status: string; durationMs: number };

/** Process mining over workflow runs: where time goes, how often each automation finishes, and which step it most often stops at. */
export function mine(rows: Row[]): ProcessStat[] {
  const by = new Map<string, Row[]>();
  for (const r of rows) by.set(r.workflow_name, [...(by.get(r.workflow_name) || []), r]);
  return [...by.entries()].map(([name, list]): ProcessStat => {
    const completed = list.filter(r => r.status === "completed").length;
    const waiting = list.filter(r => r.status === "waiting_approval").length;
    const failed = list.filter(r => ["failed", "rejected"].includes(r.status)).length;
    const durations = list.filter(r => r.status === "completed" && r.duration_ms != null).map(r => Number(r.duration_ms));
    const stepTime = new Map<string, number[]>(); const stops = new Map<string, number>();
    for (const r of list) {
      let steps: Step[] = [];
      try { steps = JSON.parse(r.steps || "[]"); } catch { /* skip unreadable */ }
      for (const s of steps) if (s.status === "completed" && s.durationMs > 0) stepTime.set(s.name, [...(stepTime.get(s.name) || []), s.durationMs]);
      if (r.status !== "completed") { const bad = steps.find(s => !["completed", "skipped"].includes(s.status)); if (bad) stops.set(bad.name, (stops.get(bad.name) || 0) + 1); }
    }
    const avg = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
    const slow = [...stepTime.entries()].map(([n, v]) => ({ name: n, avgSeconds: +(avg(v) / 1000).toFixed(1) })).sort((a, b) => b.avgSeconds - a.avgSeconds)[0] || null;
    const stop = [...stops.entries()].map(([n, count]) => ({ name: n, count })).sort((a, b) => b.count - a.count)[0] || null;
    return { name, runs: list.length, completed, failed, waiting, completionRate: Math.round((completed / list.length) * 100), avgSeconds: durations.length ? +(avg(durations) / 1000).toFixed(1) : null, slowestStep: slow, stopsAt: stop };
  }).sort((a, b) => b.runs - a.runs);
}

export async function processMining(workspaceId: string, since: string): Promise<ProcessStat[]> {
  const rows = (await db.prepare("SELECT workflow_name, status, steps, duration_ms FROM workflow_runs WHERE workspace_id = ? AND created_at >= ? ORDER BY created_at DESC LIMIT 2000").all(workspaceId, since)) as Row[];
  return mine(rows);
}
