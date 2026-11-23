import { NextResponse } from "next/server";
import db from "@/lib/server/db";
import { aiStatus } from "@/lib/server/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Non-secret health check used by the status indicator in the top bar. Never returns the API key. */
export async function GET() {
  let database = true;
  try { (await db.prepare("SELECT 1").get()); } catch { database = false; }
  return NextResponse.json({ ok: database, database, ai: aiStatus() });
}
