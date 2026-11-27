import { after, NextRequest, NextResponse } from "next/server";
import { dlpGate } from "@/lib/server/guardrails";
import { HttpError } from "@/lib/server/http";
import { friendlyAiError } from "@/lib/server/ai";
import { getSettings } from "@/lib/server/settings";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { config } from "@/lib/server/config";
import db from "@/lib/server/db";
import { transcribeAudio } from "@/lib/server/transcribe";
import { AUDIO_TYPES, extractText, IngestError, removeUpload, saveUpload, validateUpload } from "@/lib/server/ingest";
import { chunkText } from "@/lib/server/retrieval/chunking";
import { embedPending } from "@/lib/server/retrieval";
import { audit, guarded } from "@/lib/server/workspace";
import { jsonError } from "@/lib/server/http";
import { ROLES, ROLE_RANK, isRole } from "@/lib/permissions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** SQL fragment: only documents whose `access` level the caller's role may open. */
function visible(role: string) {
  const allowed = ROLES.filter(r => ROLE_RANK[r] <= ROLE_RANK[role as keyof typeof ROLE_RANK]);
  return { sql: `d.access IN (${allowed.map(() => "?").join(",")})`, params: allowed as string[] };
}

const cleanFolder = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, 40);

export const GET = guarded("read", async (request: NextRequest, ctx) => {
  const { workspaceId } = ctx;
  const vis = visible(ctx.role);
  const id = request.nextUrl.searchParams.get("id");
  if (id) {
    const doc = (await db.prepare(
      `SELECT d.id, d.name, d.mime_type as mimeType, d.size, d.source, d.access, d.folder, d.owner, d.verified_at as verifiedAt, d.verified_by as verifiedBy, d.review_by as reviewBy, d.created_at as createdAt, substr(d.content, 1, 6000) as preview, length(d.content) as characters
         FROM documents d WHERE d.id = ? AND d.workspace_id = ? AND ${vis.sql}`
    ).get(id, workspaceId, ...vis.params));
    return doc ? NextResponse.json(doc) : jsonError("Document not found.", 404);
  }
  const rows = (await db.prepare(
    `SELECT d.id, d.name, d.mime_type as mimeType, d.size, d.source, d.access, d.folder, d.owner, d.verified_at as verifiedAt, d.verified_by as verifiedBy, d.review_by as reviewBy, d.created_at as createdAt,
            (SELECT COUNT(*) FROM chunks c WHERE c.document_id = d.id) as chunks
       FROM documents d WHERE d.workspace_id = ? AND ${vis.sql} ORDER BY d.created_at DESC`
  ).all(workspaceId, ...vis.params));
  return NextResponse.json(rows);
});

export const POST = guarded("write", async (request: NextRequest, ctx) => {
  const { workspaceId } = ctx;
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return jsonError("Upload must be sent as a file form.");
  }
  const file = form.get("file");
  if (!(file instanceof File)) return jsonError("Choose a file to upload.");
  const accessRaw = String(form.get("access") || "viewer");
  const access = isRole(accessRaw) ? accessRaw : "viewer";
  if (ROLE_RANK[access] > ROLE_RANK[ctx.role]) return jsonError("You cannot restrict a document to a role above your own.", 403);
  const folder = cleanFolder(form.get("folder"));
  try {
    const { mimeType } = validateUpload(file.name, file.size);
    const buffer = Buffer.from(await file.arrayBuffer());
    const settings = await getSettings(workspaceId);
    const content = AUDIO_TYPES[path.extname(file.name).toLowerCase()]
      ? await transcribeAudio({ name: file.name, buffer, workspaceId, userId: ctx.userId, model: settings.model, blockedTerms: settings.terms })
      : await extractText(file.name, buffer);
    await dlpGate(ctx, settings.dlpMode, [content], `the file "${file.name}"`);
    const chunks = chunkText(content);
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    const filePath = await saveUpload(id, file.name, buffer);
    await db.transaction(async tx => {
      await tx.prepare("INSERT INTO documents (id, workspace_id, name, mime_type, size, content, file_path, source, access, folder, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'upload', ?, ?, ?)")
        .run(id, workspaceId, file.name.slice(0, 200), mimeType, file.size, content, filePath, access, folder, createdAt);
      for (let idx = 0; idx < chunks.length; idx++) {
        await tx.prepare("INSERT INTO chunks (id, document_id, workspace_id, idx, text) VALUES (?, ?, ?, ?, ?)").run(`${id}:${idx}`, id, workspaceId, idx, chunks[idx]);
      }
    });
    // after() keeps the serverless function alive until indexing finishes; a bare background promise gets frozen mid-transaction and leaves the database locked.
    after(() => embedPending(workspaceId).catch(e => console.error("[documents] embedding failed", e instanceof Error ? e.message : e)));
    await audit(ctx, "document.uploaded", file.name, access === "viewer" ? "Visible to everyone" : `Restricted to ${access}s`);
    return NextResponse.json({ id, name: file.name, size: file.size, chunks: chunks.length, createdAt }, { status: 201 });
  } catch (error) {
    if (error instanceof IngestError) return jsonError(error.message, 400);
    if (error instanceof HttpError) return jsonError(error.message, error.status);
    if (AUDIO_TYPES[path.extname(file.name).toLowerCase()]) { const f = friendlyAiError(error); return jsonError(f.message, f.status); }
    console.error("[documents] upload failed", error);
    return jsonError("Upload failed. Please try again.", 500);
  }
});

export const PATCH = guarded("write", async (request: NextRequest, ctx) => {
  const body = await request.json().catch(() => ({})) as { id?: string; access?: string; folder?: string; owner?: string; verify?: boolean; reviewDays?: number };
  if (!body.id) return jsonError("Choose a document.");
  const hasAccess = body.access !== undefined;
  const hasFolder = body.folder !== undefined;
  const hasTrust = body.verify !== undefined || body.owner !== undefined;
  if (!hasAccess && !hasFolder && !hasTrust) return jsonError("Choose an access level, a folder or a verification.");
  if (hasAccess) {
    if (!isRole(body.access)) return jsonError("Choose a valid access level.");
    if (ROLE_RANK[body.access] > ROLE_RANK[ctx.role]) return jsonError("You cannot restrict a document to a role above your own.", 403);
  }
  const vis = visible(ctx.role);
  const doc = (await db.prepare(`SELECT d.id FROM documents d WHERE d.id = ? AND d.workspace_id = ? AND ${vis.sql}`).get(body.id, ctx.workspaceId, ...vis.params));
  if (!doc) return jsonError("Document not found.", 404);
  if (hasAccess) {
    (await db.prepare("UPDATE documents SET access = ? WHERE id = ? AND workspace_id = ?").run(body.access, body.id, ctx.workspaceId));
    (await audit(ctx, "document.access_changed", body.id, `Now: ${body.access}`));
  }
  if (hasFolder) {
    const folder = cleanFolder(body.folder);
    (await db.prepare("UPDATE documents SET folder = ? WHERE id = ? AND workspace_id = ?").run(folder, body.id, ctx.workspaceId));
    (await audit(ctx, "document.moved", body.id, folder ? `Folder: ${folder}` : "Removed from folder"));
  }
  if (hasTrust) {
    if (body.owner !== undefined) await db.prepare("UPDATE documents SET owner = ? WHERE id = ? AND workspace_id = ?").run(cleanFolder(body.owner).slice(0, 80), body.id, ctx.workspaceId);
    if (body.verify === true) {
      const days = Math.min(730, Math.max(7, Math.round(Number(body.reviewDays) || 180)));
      const now = new Date();
      await db.prepare("UPDATE documents SET verified_at = ?, verified_by = ?, review_by = ? WHERE id = ? AND workspace_id = ?")
        .run(now.toISOString(), ctx.userName, new Date(now.getTime() + days * 86_400_000).toISOString(), body.id, ctx.workspaceId);
      (await audit(ctx, "document.verified", body.id, `Review again in ${days} days`));
    } else if (body.verify === false) {
      await db.prepare("UPDATE documents SET verified_at = NULL, verified_by = NULL, review_by = NULL WHERE id = ? AND workspace_id = ?").run(body.id, ctx.workspaceId);
      (await audit(ctx, "document.unverified", body.id));
    }
  }
  return NextResponse.json({ success: true });
});

export const DELETE = guarded("write", async (request: NextRequest, ctx) => {
  const { workspaceId } = ctx;
  const id = request.nextUrl.searchParams.get("id");
  if (!id) return jsonError("Document id is required.");
  const vis = visible(ctx.role);
  const doc = (await db.prepare(`SELECT d.name, d.file_path as filePath FROM documents d WHERE d.id = ? AND d.workspace_id = ? AND ${vis.sql}`).get(id, workspaceId, ...vis.params)) as { name: string; filePath: string | null } | undefined;
  if (!doc) return jsonError("Document not found.", 404);
  (await db.prepare("DELETE FROM documents WHERE id = ? AND workspace_id = ?").run(id, workspaceId));
  // Files uploaded by the original MVP have no stored path; they used the "<id>-<safe name>" pattern.
  const legacyPath = path.join(config.uploadDir, `${id}-${doc.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-100)}`);
  await removeUpload(doc.filePath || legacyPath);
  (await audit(ctx, "document.deleted", doc.name));
  return NextResponse.json({ success: true });
});
