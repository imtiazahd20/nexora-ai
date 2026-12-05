import { NextRequest, NextResponse } from "next/server";
import { friendlyAiError } from "@/lib/server/ai";
import { HttpError, jsonError } from "@/lib/server/http";
import { widgetAnswer, widgetTitle } from "@/lib/server/widget";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

/** Public on purpose: used by the website chat box. It only ever sees documents an admin marked public. */
export async function GET(request: NextRequest) {
  const w = await widgetTitle(request.nextUrl.searchParams.get("key") || "");
  return w ? NextResponse.json(w) : jsonError("This chat is not available.", 404);
}

export async function POST(request: NextRequest) {
  let body: { key?: unknown; message?: unknown };
  try { body = await request.json(); } catch { return jsonError("Send valid JSON.", 400); }
  try {
    return NextResponse.json(await widgetAnswer(typeof body.key === "string" ? body.key : "", typeof body.message === "string" ? body.message : ""));
  } catch (e) {
    if (e instanceof HttpError) return jsonError(e.message, e.status);
    console.error("[widget] failed", e);
    const f = friendlyAiError(e);
    return jsonError("Sorry, I couldn't answer just now. Please try again in a moment.", f.status >= 500 ? 503 : f.status);
  }
}
