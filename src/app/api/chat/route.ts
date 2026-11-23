import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import db, { parseJsonArray } from "@/lib/server/db";
import { buildMessages, friendlyAiError, getModel, type ChatMessage } from "@/lib/server/ai";
import { retriever, uniqueSources } from "@/lib/server/retrieval";
import { audit, guarded } from "@/lib/server/workspace";
import { jsonError, readJson } from "@/lib/server/http";

export const runtime = "nodejs";
export const maxDuration = 60; // seconds; applies to online hosting
export const dynamic = "force-dynamic";

const ASSISTANT_SYSTEM =
  "You are NEXORA, an enterprise AI assistant. Be clear, useful and concise, and format answers in Markdown. " +
  "Distinguish facts from the reference material (with citations) from your own general suggestions. " +
  "If the reference material has nothing relevant, do not refuse and do not stop at \"not found\": answer the question fully from your general public knowledge, " +
  "opening with one short line saying that no matching company documents were found and that the answer uses general public information. " +
  "Never invent company-specific facts, and do not cite sources you were not given.";

const bodySchema = z.object({
  prompt: z.string({ required_error: "Enter a message." }).trim().min(1, "Enter a message.").max(12000, "Message is too long (12,000 characters max)."),
  conversationId: z.string().uuid().optional()
});

/**
 * Streams the answer as newline-delimited JSON events:
 *   {"type":"meta","conversationId","sources"} → {"type":"delta","text"}… → {"type":"done"} | {"type":"error","message"}
 */
export const POST = guarded("chat", async (request: NextRequest, ctx) => {
  const { workspaceId } = ctx;
  const parsed = await readJson(request, bodySchema);
  if (!parsed.ok) return parsed.response;
  const { prompt } = parsed.data;

  let model;
  try { model = getModel(); } catch (e) { const f = friendlyAiError(e); return jsonError(f.message, f.status); }

  let conversationId = parsed.data.conversationId;
  if (conversationId && !(await db.prepare("SELECT 1 FROM conversations WHERE id = ? AND workspace_id = ? AND (user_id = ? OR user_id IS NULL)").get(conversationId, workspaceId, ctx.userId))) {
    conversationId = undefined;
  }
  const now = new Date().toISOString();
  if (!conversationId) {
    conversationId = randomUUID();
    (await db.prepare("INSERT INTO conversations (id, workspace_id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(conversationId, workspaceId, ctx.userId, prompt.replace(/\s+/g, " ").slice(0, 72), now, now));
  }

  // Conversation memory: the last 10 messages give the model context for follow-up questions.
  const history = ((await db.prepare("SELECT role, content FROM messages WHERE conversation_id = ? ORDER BY created_at DESC LIMIT 10")
    .all(conversationId)) as ChatMessage[]).reverse();
  const lastUserTurn = [...history].reverse().find(m => m.role === "user")?.content || "";
  const context = await retriever.search({ workspaceId, role: ctx.role, query: `${prompt} ${prompt.length < 60 ? lastUserTurn : ""}` });
  const sources = uniqueSources(context);
  (await db.prepare("INSERT INTO messages (id, conversation_id, role, content, sources, created_at) VALUES (?, ?, 'user', ?, '[]', ?)")
    .run(randomUUID(), conversationId, prompt, now));

  const messages = buildMessages({ system: ASSISTANT_SYSTEM, prompt, context, history });
  const encoder = new TextEncoder();
  const cid = conversationId;

  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: object) => controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
      send({ type: "meta", conversationId: cid, sources });
      let answer = "";
      try {
        for await (const delta of model.stream(messages)) {
          answer += delta;
          send({ type: "delta", text: delta });
        }
        if (!answer.trim()) answer = "I couldn't generate a response.";
        (await db.prepare("INSERT INTO messages (id, conversation_id, role, content, sources, created_at) VALUES (?, ?, 'assistant', ?, ?, ?)")
          .run(randomUUID(), cid, answer, JSON.stringify(sources), new Date().toISOString()));
        (await db.prepare("UPDATE conversations SET updated_at = ? WHERE id = ?").run(new Date().toISOString(), cid));
        send({ type: "done" });
      } catch (error) {
        console.error("[chat] model error", error);
        send({ type: "error", message: friendlyAiError(error).message });
      } finally {
        controller.close();
      }
    }
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" } });
});

export const GET = guarded("chat", async (request: NextRequest, ctx) => {
  const { workspaceId } = ctx;
  const id = request.nextUrl.searchParams.get("id");
  if (id) {
    const conv = (await db.prepare("SELECT id, title FROM conversations WHERE id = ? AND workspace_id = ? AND (user_id = ? OR user_id IS NULL)").get(id, workspaceId, ctx.userId));
    if (!conv) return jsonError("Conversation not found.", 404);
    const messages = ((await db.prepare("SELECT id, role, content, sources FROM messages WHERE conversation_id = ? ORDER BY created_at ASC, role DESC").all(id)) as
      { id: string; role: string; content: string; sources: string }[]).map(m => ({ ...m, sources: parseJsonArray(m.sources) }));
    return NextResponse.json({ ...conv, messages });
  }
  return NextResponse.json((await db.prepare(
    `SELECT c.id, c.title, c.updated_at as updatedAt, (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) as messages
       FROM conversations c WHERE c.workspace_id = ? AND (c.user_id = ? OR c.user_id IS NULL) ORDER BY c.updated_at DESC LIMIT 50`
  ).all(workspaceId, ctx.userId)));
});

export const DELETE = guarded("chat", async (request: NextRequest, ctx) => {
  const { workspaceId } = ctx;
  const id = request.nextUrl.searchParams.get("id");
  if (!id) return jsonError("Conversation id is required.");
  (await db.prepare("DELETE FROM conversations WHERE id = ? AND workspace_id = ? AND (user_id = ? OR user_id IS NULL)").run(id, workspaceId, ctx.userId));
  return NextResponse.json({ success: true });
});
