import { NextRequest, NextResponse } from "next/server";
import { fireHook } from "@/lib/server/workflow-hooks";
import { HttpError, jsonError } from "@/lib/server/http";
import { friendlyAiError } from "@/lib/server/ai";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

/**
 * Public on purpose: the long secret in the address is the credential. Send JSON {"input": "..."} or plain text.
 * Runs the workflow as the person who made the link; steps that need approval still wait for an admin.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  let input = "";
  try {
    const raw = await request.text();
    if ((request.headers.get("content-type") || "").includes("application/json")) {
      try { const j = JSON.parse(raw) as { input?: unknown }; input = typeof j.input === "string" ? j.input : ""; } catch { return jsonError("Send valid JSON like {\"input\": \"text\"}.", 400); }
    } else input = raw;
  } catch { return jsonError("Could not read the request.", 400); }
  try {
    return NextResponse.json(await fireHook(token, input));
  } catch (e) {
    if (e instanceof HttpError) return jsonError(e.message, e.status);
    console.error("[hooks] failed", e);
    const f = friendlyAiError(e);
    return jsonError(f.message, f.status);
  }
}
