import { NextRequest, NextResponse } from "next/server";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import db from "@/lib/server/db";
import { config } from "@/lib/server/config";
import { hashPassword } from "@/lib/server/password";
import { createSession, audit } from "@/lib/server/workspace";
import { ensureStarterAgents } from "@/lib/server/seed";
import { jsonError, readJson } from "@/lib/server/http";
import { credentialFields } from "@/lib/server/credentials";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** First-run only: creates the first admin and adopts any data created before accounts existed. */
export async function POST(request: NextRequest) {
  const parsed = await readJson(request, z.object({ ...credentialFields, setupCode: z.string().optional() }));
  if (!parsed.ok) return parsed.response;
  // When NEXORA_SETUP_CODE is set (required for any online deployment), only someone who knows it can create the first admin.
  const required = process.env.NEXORA_SETUP_CODE;
  if (config.hosted && !required) return jsonError("Online setup is locked. Ask whoever deployed NEXORA to set NEXORA_SETUP_CODE.", 403);
  if (required) {
    const given = Buffer.from(parsed.data.setupCode ?? "");
    const want = Buffer.from(required);
    if (given.length !== want.length || !timingSafeEqual(given, want)) return jsonError("The setup code is wrong.", 403);
  }
  const userCount = ((await db.prepare("SELECT COUNT(*) as c FROM users").get()) as { c: number }).c;
  if (userCount > 0) return jsonError("Setup is already complete. Please sign in.", 409);
  const { name, email, password } = parsed.data;
  const userId = randomUUID();
  const now = new Date().toISOString();
  await db.transaction(async tx => {
    (await tx.prepare("INSERT INTO workspaces (id, name, created_at) VALUES ('default', ?, ?) ON CONFLICT DO NOTHING").run(config.workspaceName, now));
    (await tx.prepare("INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)").run(userId, email, name, hashPassword(password), now));
    (await tx.prepare("INSERT INTO memberships (user_id, workspace_id, role) VALUES (?, 'default', 'admin')").run(userId));
  });
  await ensureStarterAgents("default");
  await createSession(userId, "default");
  await audit({ workspaceId: "default", userId, userName: name }, "account.created", email, "First admin created");
  return NextResponse.json({ success: true }, { status: 201 });
}
