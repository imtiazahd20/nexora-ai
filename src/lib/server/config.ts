import "server-only";
import path from "node:path";

/**
 * Central server-side configuration. Secrets are read here and never leave the server.
 * Nothing in this file may be imported by a client component ("server-only" enforces that at build time).
 */
/** True when running on an online database (e.g. Vercel + Supabase): there is no local disk to keep files on. */
const hosted = Boolean(process.env.DATABASE_URL?.trim()) || process.env.NEXORA_DB_DRIVER?.trim().toLowerCase() === "pglite";

export const config = {
  hosted,
  /** Outgoing email (invitations). Any SMTP account works, e.g. Gmail with an "app password". */
  mail: {
    host: process.env.SMTP_HOST?.trim() || "",
    port: Number(process.env.SMTP_PORT || 465),
    user: process.env.SMTP_USER?.trim() || "",
    pass: process.env.SMTP_PASS || "",
    from: process.env.MAIL_FROM?.trim() || "",
    publicUrl: process.env.NEXORA_PUBLIC_URL?.trim().replace(/\/$/, "") || ""
  },
  workspaceName: process.env.NEXORA_WORKSPACE_NAME?.trim() || "Acme Workspace",
  dbPath: path.resolve(process.env.NEXORA_DB_PATH || "./data/nexora.sqlite"),
  uploadDir: path.resolve(process.env.NEXORA_UPLOAD_DIR || "./uploads"),
  maxUploadBytes: 12 * 1024 * 1024,
  maxExtractedChars: 2_000_000,
  ai: {
    apiKey: process.env.OPENAI_API_KEY?.trim() || "",
    model: process.env.OPENAI_MODEL?.trim() || "gpt-4.1-mini",
    baseURL: process.env.OPENAI_BASE_URL?.trim() || undefined,
    /** Tried when the main model is overloaded (503/429). Defaults to a Gemini lite model when using Google's endpoint. */
    fallbackModel: process.env.OPENAI_FALLBACK_MODEL?.trim() || (/googleapis\.com/.test(process.env.OPENAI_BASE_URL || "") ? "gemini-3.1-flash-lite" : ""),
    /** Extra models an admin may pick in Governance (comma-separated OPENAI_MODELS). */
    extraModels: (process.env.OPENAI_MODELS || "").split(",").map(m => m.trim()).filter(Boolean),
    /** "auto" = OpenAI embeddings when a key is set, otherwise the built-in offline embeddings. */
    embeddings: (process.env.NEXORA_EMBEDDINGS?.trim().toLowerCase() || "auto") as "auto" | "local" | "openai",
    embeddingModel: process.env.OPENAI_EMBEDDING_MODEL?.trim() || "text-embedding-3-small"
  }
};

/** Models an admin can choose from: the default, the backup, and any listed in OPENAI_MODELS. */
export function allowedModels(): string[] {
  return Array.from(new Set([config.ai.model, config.ai.fallbackModel, ...config.ai.extraModels].filter(Boolean)));
}

/** Public, non-secret view of the AI setup. Safe to send to the browser. */
export function aiStatus() {
  return {
    configured: Boolean(config.ai.apiKey),
    model: config.ai.model,
    provider: config.ai.baseURL ? "OpenAI-compatible endpoint" : "OpenAI"
  };
}
