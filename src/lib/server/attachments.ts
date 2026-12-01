import "server-only";
import path from "node:path";
import type { AudioAttachment, ImageAttachment, TextAttachment } from "@/lib/server/ai";
import { extractText, IngestError, validateUpload } from "@/lib/server/ingest";

export type Extras = { attachments: TextAttachment[]; images: ImageAttachment[]; audios: AudioAttachment[] };

// Files attached to one chat message or one agent task. They are read for that request only and are not added to the Knowledge Hub.
// The 4 MB total keeps requests under Vercel's 4.5 MB body limit.
export const MAX_FILES = 4;
export const MAX_TOTAL_BYTES = 4 * 1024 * 1024;
const MAX_CHARS_PER_FILE = 40_000;
const MAX_CHARS_TOTAL = 100_000;
const IMAGE_TYPES: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif" };

const AUDIO_TYPES: Record<string, "mp3" | "wav"> = { ".mp3": "mp3", ".wav": "wav" };

export async function readAttachments(files: File[]): Promise<Extras> {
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

