import { NextRequest, NextResponse } from "next/server";
import { cronAuthorized, syncAllConnectors } from "@/lib/server/scheduled-sync";
import { runDueSchedules } from "@/lib/server/workflow-schedules";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Daily job, called by Vercel Cron: re-syncs connected tools, then runs scheduled workflows. Does nothing unless CRON_SECRET is set and matches. */
export async function GET(request: NextRequest) {
  if (!process.env.CRON_SECRET) return NextResponse.json({ error: "Scheduled sync is not switched on." }, { status: 503 });
  if (!cronAuthorized(request.headers.get("authorization"))) return NextResponse.json({ error: "Not allowed." }, { status: 401 });
  const results = await syncAllConnectors();
  const schedules = await runDueSchedules();
  return NextResponse.json({ synced: results.filter(r => r.ok).length, failed: results.filter(r => !r.ok).length, results, schedules });
}
