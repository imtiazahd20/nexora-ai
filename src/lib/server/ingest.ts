import "server-only";
import fs from "node:fs/promises";
import path from "node:path";
import { config } from "@/lib/server/config";

/**
 * Document ingestion: validate → extract text → store the original file.
 * Connectors (SharePoint, Google Drive, ...) will reuse `extractText` for files they sync.
 */
export const SUPPORTED_TYPES: Record<string, string> = {
  ".pdf": "application/pdf",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".txt": "text/plain",
  ".md": "text/markdown",
  ".markdown": "text/markdown",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".csv": "text/csv",
  ".json": "application/json"
};

export const AUDIO_TYPES: Record<string, { mimeType: string; format: "mp3" | "wav" }> = {
  ".mp3": { mimeType: "audio/mpeg", format: "mp3" },
  ".wav": { mimeType: "audio/wav", format: "wav" }
};
/** Online hosting limits a request to about 4.5 MB, so recordings are capped just under that. */
export const MAX_AUDIO_BYTES = 3_500_000;

export class IngestError extends Error {}

export function validateUpload(name: string, size: number) {
  const ext = path.extname(name).toLowerCase();
  if (AUDIO_TYPES[ext]) {
    if (size === 0) throw new IngestError(`"${name}" is empty.`);
    if (size > MAX_AUDIO_BYTES) throw new IngestError(`"${name}" is larger than the 3.5 MB limit for recordings (about 3 to 4 minutes of MP3). Trim it or lower its quality and try again.`);
    return { ext, mimeType: AUDIO_TYPES[ext].mimeType };
  }
  if (!SUPPORTED_TYPES[ext]) throw new IngestError(`"${name}" is not a supported file type. Upload PDF, Word, Excel (.xlsx), TXT, Markdown, CSV, JSON or an MP3/WAV recording.`);
  if (size === 0) throw new IngestError(`"${name}" is empty.`);
  if (size > config.maxUploadBytes) throw new IngestError(`"${name}" is larger than the 12 MB limit.`);
  return { ext, mimeType: SUPPORTED_TYPES[ext] };
}

const MAX_SHEETS = 25;
const MAX_ROWS_PER_SHEET = 5000;

/** Turns every sheet of an Excel workbook into plain text: "Sheet: Name" then one "a | b | c" line per row. */
async function spreadsheetText(buffer: Buffer): Promise<string> {
  const { default: readXlsxFile, readSheetNames } = await import("read-excel-file/node");
  const names = (await readSheetNames(buffer)).slice(0, MAX_SHEETS);
  const parts: string[] = [];
  for (const name of names) {
    const rows = (await readXlsxFile(buffer, { sheet: name })).slice(0, MAX_ROWS_PER_SHEET);
    const lines = rows
      .map(row => row.map(cell => (cell instanceof Date ? cell.toISOString().slice(0, 10) : cell == null ? "" : String(cell).replace(/\s+/g, " ").trim())).join(" | ").replace(/(\s*\|\s*)+$/, ""))
      .filter(line => line.trim());
    if (lines.length) parts.push(`Sheet: ${name}\n${lines.join("\n")}`);
  }
  return parts.join("\n\n");
}

export async function extractText(name: string, buffer: Buffer): Promise<string> {
  const ext = path.extname(name).toLowerCase();
  let text: string;
  try {
    if (ext === ".pdf") {
      const { extractText: pdfText, getDocumentProxy } = await import("unpdf");
      const pdf = await getDocumentProxy(new Uint8Array(buffer));
      text = (await pdfText(pdf, { mergePages: true })).text;
    } else if (ext === ".docx") {
      const mammoth = (await import("mammoth")).default;
      text = (await mammoth.extractRawText({ buffer })).value;
    } else if (ext === ".xlsx") {
      text = await spreadsheetText(buffer);
    } else if (SUPPORTED_TYPES[ext]) {
      text = buffer.toString("utf8").replace(/^﻿/, "");
    } else {
      throw new IngestError("Unsupported file type.");
    }
  } catch (error) {
    if (error instanceof IngestError) throw error;
    throw new IngestError(`Could not read "${name}". The file may be damaged, password-protected or a scanned image without text.`);
  }
  text = text.replace(/\u0000/g, "").trim();
  if (!text) throw new IngestError(`No readable text was found in "${name}". Scanned PDFs need OCR, which is not part of this MVP.`);
  if (text.length > config.maxExtractedChars) text = text.slice(0, config.maxExtractedChars);
  return text;
}

/** Stores the original file locally. Returns the server-side path (never sent to the browser), or null when hosted online. */
export async function saveUpload(id: string, originalName: string, buffer: Buffer): Promise<string | null> {
  if (config.hosted) return null; // online hosting has no disk: only the extracted text is kept
  await fs.mkdir(config.uploadDir, { recursive: true });
  const safeName = path.basename(originalName).replace(/[^a-zA-Z0-9._-]/g, "_").slice(-100);
  const filePath = path.join(config.uploadDir, `${id}-${safeName}`);
  await fs.writeFile(filePath, buffer, { flag: "wx" });
  return filePath;
}

export async function removeUpload(filePath: string | null | undefined) {
  if (!filePath) return;
  const resolved = path.resolve(filePath);
  if (!resolved.startsWith(config.uploadDir + path.sep)) return; // never delete outside the upload folder
  await fs.rm(resolved, { force: true });
}
