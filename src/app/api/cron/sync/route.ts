import { NextRequest, NextResponse } from "next/server";
import { cronAuthorized, syncAllConnectors } from "@/lib/server/scheduled-sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Daily connector sync, called by Vercel Cron. Does nothing unless CRON_SECRET is set and matches. */
export async function GET(request: NextRequest) {
  if (!process.env.CRON_SECRET) return NextResponse.json({ error: "Scheduled sync is not switched on." }, { status: 503 });
  if (!cronAuthorized(request.headers.get("authorization"))) return NextResponse.json({ error: "Not allowed." }, { status: 401 });
  const results = await syncAllConnectors();
  return NextResponse.json({ synced: results.filter(r => r.ok).length, failed: results.filter(r => !r.ok).length, results });
}
