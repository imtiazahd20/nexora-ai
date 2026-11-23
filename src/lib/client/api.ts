import type { Source } from "@/lib/types";

/** Browser-side API helpers. They only talk to NEXORA's own server routes — never to the AI provider directly. */
export class ApiError extends Error {
  constructor(message: string, public status: number, public data: Record<string, unknown> = {}) { super(message); }
}

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { cache: "no-store", ...init });
  } catch {
    throw new ApiError("Could not reach the NEXORA server. Is it still running in your Terminal?", 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError((data as { error?: string }).error || `Request failed (${res.status}).`, res.status, data);
  return data as T;
}

export function sendJson<T>(url: string, body: unknown, method: "POST" | "PUT" | "PATCH" = "POST") {
  return api<T>(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

export function remove(url: string) {
  return api<{ success: boolean }>(url, { method: "DELETE" });
}

type ChatHandlers = {
  onMeta: (meta: { conversationId: string; sources: Source[] }) => void;
  onDelta: (text: string) => void;
};

/** Streams an assistant answer. Resolves when done; rejects with a readable message on failure. */
export async function streamChat(body: { prompt: string; conversationId?: string; files?: File[] }, handlers: ChatHandlers) {
  let res: Response;
  try {
    if (body.files?.length) {
      const form = new FormData(); // the browser sets the multipart header itself
      form.append("prompt", body.prompt);
      if (body.conversationId) form.append("conversationId", body.conversationId);
      for (const file of body.files) form.append("files", file, file.name);
      res = await fetch("/api/chat", { method: "POST", body: form });
    } else {
      res = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prompt: body.prompt, conversationId: body.conversationId }) });
    }
  } catch {
    throw new ApiError("Could not reach the NEXORA server. Is it still running in your Terminal?", 0);
  }
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError((data as { error?: string }).error || `Assistant request failed (${res.status}).`, res.status);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() || "";
    for (const line of lines) {
      if (!line.trim()) continue;
      const event = JSON.parse(line);
      if (event.type === "meta") handlers.onMeta(event);
      else if (event.type === "delta") handlers.onDelta(event.text);
      else if (event.type === "error") throw new ApiError(event.message, 502);
    }
  }
}

/** Reads a newline-delimited JSON event stream (used by agent teams). Resolves when the stream ends. */
export async function streamEvents<E extends { type: string }>(url: string, body: unknown, onEvent: (e: E) => void) {
  let res: Response;
  try {
    res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    throw new ApiError("Could not reach the NEXORA server. Is it still running in your Terminal?", 0);
  }
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError((data as { error?: string }).error || `Request failed (${res.status}).`, res.status);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() || "";
    for (const line of lines) if (line.trim()) onEvent(JSON.parse(line) as E);
  }
}

export function prettyDate(value: string) {
  return new Date(value).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}
export function prettyDateTime(value: string) {
  return new Date(value).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}
export function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
