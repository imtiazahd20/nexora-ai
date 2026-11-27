import { NextRequest, NextResponse } from "next/server";
import { addUserFact, parseRememberRequest, userMemoryBlock } from "@/lib/server/user-memory";
import { dlpGate } from "@/lib/server/guardrails";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import db, { parseJsonArray } from "@/lib/server/db";
import path from "node:path";
import { buildMessages, friendlyAiError, getModel, type ChatMessage, type AudioAttachment, type ImageAttachment, type TextAttachment } from "@/lib/server/ai";
import { extractText, IngestError, validateUpload } from "@/lib/server/ingest";
import { retriever, uniqueSources } from "@/lib/server/retrieval";
import { audit, guarded } from "@/lib/server/workspace";
import { getSettings, routeModel } from "@/lib/server/settings";
import { jsonError, readJson } from "@/lib/server/http";

export const runtime = "nodejs";
export const maxDuration = 60; // seconds; applies to online hosting
export const dynamic = "force-dynamic";

const ASSISTANT_SYSTEM =
  "You are NEXORA, an enterprise AI assistant. Be clear, useful and concise, and format answers in Markdown. " +
  "Answer primarily from the reference material (the user's uploaded documents) and cite the files you use. " +
  "If the documents do not cover the question, or only partly cover it, answer the rest fully from your general public knowledge, " +
  "saying in one short line that the uploaded documents do not cover that part. Do not refuse and do not stop at \"not found\". " +
  "Never invent company-specific facts, and do not cite sources you were not given.";

const bodySchema = z.object({
  prompt: z.string({ required_error: "Enter a message." }).trim().min(1, "Enter a message.").max(12000, "Message is too long (12,000 characters max)."),
  conversationId: z.string().uuid().optional()
});

// Files attached to a chat message. They are read for that one message and are not added to the Knowledge Hub.
// The 4 MB total keeps requests under Vercel's 4.5 MB body limit.
const MAX_FILES = 4;
const MAX_TOTAL_BYTES = 4 * 1024 * 1024;
const MAX_CHARS_PER_FILE = 40_000;
const MAX_CHARS_TOTAL = 100_000;
const IMAGE_TYPES: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif" };

const AUDIO_TYPES: Record<string, "mp3" | "wav"> = { ".mp3": "mp3", ".wav": "wav" };

async function readAttachments(files: File[]): Promise<{ attachments: TextAttachment[]; images: ImageAttachment[]; audios: AudioAttachment[] }> {
  if (files.length > MAX_FILES) throw new IngestError(`Attach at most ${MAX_FILES} files per message.`);
  if (files.reduce((n, f) => n + f.size, 0) > MAX_TOTAL_BYTES) throw new IngestError("Attached files are larger than 4 MB in total. Attach fewer or smaller files.");
  const attachments: TextAttachment[] = [];
  const images: ImageAttachment[] = [];
  const audios: AudioAttachment[] = [];
  let chars = 0;
  for (const file of files) {
    const ext = path.extname(file.name).toLowerCase();
    const buffer = Buffer.from(await file.arrayBuffer());
    if (IMAGE_TYPES[ext]) {
      if (!buffer.length) throw new IngestError(`"${file.name}" is empty.`);
      images.push({ name: file.name, dataUrl: `data:${IMAGE_TYPES[ext]};base64,${buffer.toString("base64")}` });
      continue;
    }
    if (AUDIO_TYPES[ext]) {
      if (!buffer.length) throw new IngestError(`"${file.name}" is empty.`);
      audios.push({ name: file.name, data: buffer.toString("base64"), format: AUDIO_TYPES[ext] });
      continue;
    }
    try { validateUpload(file.name, buffer.length); } catch {
      throw new IngestError(`"${file.name}" can't be attached. Use a PDF, Word (.docx), CSV, TXT, Markdown, JSON image (PNG, JPG, WEBP, GIF) or audio (MP3, WAV) file.`);
    }
    let text = await extractText(file.name, buffer);
    if (text.length > MAX_CHARS_PER_FILE) text = text.slice(0, MAX_CHARS_PER_FILE) + "\n[…file shortened…]";
    chars += text.length;
    if (chars > MAX_CHARS_TOTAL) throw new IngestError("The attached files contain too much text for one question. Attach fewer or shorter files.");
    attachments.push({ name: file.name, text });
  }
  return { attachments, images, audios };
}

/**
 * Streams the answer as newline-delimited JSON events:
 *   {"type":"meta","conversationId","sources"} → {"type":"delta","text"}… → {"type":"done"} | {"type":"error","message"}
 * The body is JSON, or multipart form data (prompt, conversationId, files) when files are attached.
 */
export const POST = guarded("chat", async (request: NextRequest, ctx) => {
  const { workspaceId } = ctx;
  let input: z.infer<typeof bodySchema>;
  let files: File[] = [];
  if ((request.headers.get("content-type") || "").includes("multipart/form-data")) {
    let form: FormData;
    try { form = await request.formData(); } catch { return jsonError("Could not read the attached files. Try again with smaller files."); }
    const checked = bodySchema.safeParse({ prompt: String(form.get("prompt") ?? ""), conversationId: form.get("conversationId") || undefined });
    if (!checked.success) return jsonError(checked.error.issues[0]?.message || "Enter a message.");
    input = checked.data;
    files = form.getAll("files").filter((f): f is File => typeof f !== "string" && f.size >= 0 && "name" in f);
  } else {
    const parsed = await readJson(request, bodySchema);
    if (!parsed.ok) return parsed.response;
    input = parsed.data;
  }
  const { prompt } = input;
  let extra: { attachments: TextAttachment[]; images: ImageAttachment[]; audios: AudioAttachment[] } = { attachments: [], images: [], audios: [] };
  try { extra = await readAttachments(files); } catch (e) {
    if (e instanceof IngestError) return jsonError(e.message);
    return jsonError("Could not read the attached files.");
  }
  const attachedNote = files.length ? `\n\nAttached: ${files.map(f => f.name).join(", ")}` : "";

  let model;
  const settings = await getSettings(workspaceId);
  await dlpGate(ctx, settings.dlpMode, [prompt, ...extra.attachments.map(a => a.text)], "your message");
  // "Remember that ..." saves a personal note (only this person's chats use it).
  const remembered = parseRememberRequest(prompt);
  if (remembered) await addUserFact(workspaceId, ctx.userId, remembered);
  const personal = await userMemoryBlock(workspaceId, ctx.userId);
  try { model = getModel(routeModel(settings, prompt, { heavy: files.length > 0 }), { workspaceId, userId: ctx.userId, feature: "chat" }, settings.terms); } catch (e) { const f = friendlyAiError(e); return jsonError(f.message, f.status); }

  let conversationId = input.conversationId;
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
  const lastUserContent = [...history].reverse().find(m => m.role === "user")?.content;
  const lastUserTurn = typeof lastUserContent === "string" ? lastUserContent : "";
  const context = await retriever.search({ workspaceId, role: ctx.role, query: `${prompt} ${prompt.length < 60 ? lastUserTurn : ""}` });
  const sources = uniqueSources(context);
  (await db.prepare("INSERT INTO messages (id, conversation_id, role, content, sources, created_at) VALUES (?, ?, 'user', ?, '[]', ?)")
    .run(randomUUID(), conversationId, prompt + attachedNote, now));

  const messages = buildMessages({ system: ASSISTANT_SYSTEM, prompt, context, history, attachments: extra.attachments, images: extra.images, audios: extra.audios, brandVoice: settings.brandVoice, templates: [settings.promptExtras, personal].filter(Boolean).join("\n\n"), blockedTerms: settings.terms });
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
          .run(randomUUID(), cid, answer, JSON.stringify(sources.filter(s => answer.includes(s.name))), new Date().toISOString()));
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

const renameSchema = z.object({ title: z.string({ required_error: "Enter a name." }).trim().min(1, "Enter a name.").max(80, "The name can be 80 characters at most.") });

/** Renames a conversation. The list order (last activity) is left unchanged. */
export const PATCH = guarded("chat", async (request: NextRequest, ctx) => {
  const { workspaceId } = ctx;
  const id = request.nextUrl.searchParams.get("id");
  if (!id) return jsonError("Conversation id is required.");
  const parsed = await readJson(request, renameSchema);
  if (!parsed.ok) return parsed.response;
  const result = await db.prepare("UPDATE conversations SET title = ? WHERE id = ? AND workspace_id = ? AND (user_id = ? OR user_id IS NULL)")
    .run(parsed.data.title, id, workspaceId, ctx.userId);
  if (!result.changes) return jsonError("Conversation not found.", 404);
  return NextResponse.json({ success: true, title: parsed.data.title });
});

export const DELETE = guarded("chat", async (request: NextRequest, ctx) => {
  const { workspaceId } = ctx;
  const id = request.nextUrl.searchParams.get("id");
  if (!id) return jsonError("Conversation id is required.");
  (await db.prepare("DELETE FROM conversations WHERE id = ? AND workspace_id = ? AND (user_id = ? OR user_id IS NULL)").run(id, workspaceId, ctx.userId));
  return NextResponse.json({ success: true });
});
