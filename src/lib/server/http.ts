import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { z, type ZodTypeAny } from "zod";

/** Small helpers so every API route validates input and returns errors the same way. */
export function jsonError(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

/** Throw this inside a guarded route to return a clean error response. */
export class HttpError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

export async function readJson<S extends ZodTypeAny>(request: NextRequest, schema: S):
  Promise<{ ok: true; data: z.infer<S> } | { ok: false; response: NextResponse }> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return { ok: false, response: jsonError("The request body must be valid JSON.") };
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return { ok: false, response: jsonError(first?.message || "Invalid request.") };
  }
  return { ok: true, data: parsed.data };
}

export const idSchema = z.string().trim().min(1).max(100);
