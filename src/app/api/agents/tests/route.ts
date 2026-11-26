import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { addTest, listTests, MAX_TESTS, removeTest, runTests } from "@/lib/server/agent-tests";
import { jsonError, readJson } from "@/lib/server/http";
import { audit, guarded } from "@/lib/server/workspace";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const GET = guarded("read", async (request: NextRequest, ctx) => {
  const agentId = request.nextUrl.searchParams.get("agentId");
  if (!agentId) return jsonError("Choose an agent.");
  return NextResponse.json(await listTests(ctx.workspaceId, agentId));
});

export const POST = guarded("write", async (request: NextRequest, ctx) => {
  const parsed = await readJson(request, z.discriminatedUnion("action", [
    z.object({ action: z.literal("add"), agentId: z.string().min(1), prompt: z.string().trim().min(3, "Write the test question.").max(2000), expect: z.string().trim().max(500).default("") }),
    z.object({ action: z.literal("run"), agentId: z.string().min(1) })
  ]));
  if (!parsed.ok) return parsed.response;
  const d = parsed.data;
  if (d.action === "add") {
    const id = await addTest(ctx.workspaceId, d.agentId, d.prompt, d.expect);
    if (!id) return jsonError(`Could not add the test. An agent can have up to ${MAX_TESTS} tests.`, 409);
    return NextResponse.json({ id }, { status: 201 });
  }
  const results = await runTests(ctx, d.agentId);
  await audit(ctx, "agent.tests_run", d.agentId, `${results.filter(r => r.pass).length}/${results.length} passed`);
  return NextResponse.json({ results });
});

export const DELETE = guarded("write", async (request: NextRequest, ctx) => {
  const id = request.nextUrl.searchParams.get("id");
  if (!id) return jsonError("Choose a test.");
  await removeTest(ctx.workspaceId, id);
  return NextResponse.json({ success: true });
});
