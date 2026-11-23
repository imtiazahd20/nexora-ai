import "server-only";
import OpenAI from "openai";
import { config } from "@/lib/server/config";
import { LocalEmbedder, type Embedder } from "@/lib/server/retrieval/embeddings";

class OpenAIEmbedder implements Embedder {
  id = `openai:${config.ai.embeddingModel}`;
  private client = new OpenAI({ apiKey: config.ai.apiKey, baseURL: config.ai.baseURL, timeout: 60_000, maxRetries: 1 });
  async embed(texts: string[]) {
    const out: Float32Array[] = [];
    for (let i = 0; i < texts.length; i += 64) {
      const res = await this.client.embeddings.create({ model: config.ai.embeddingModel, input: texts.slice(i, i + 64).map(t => t.slice(0, 6000)) });
      for (const d of res.data) out.push(Float32Array.from(d.embedding));
    }
    return out;
  }
}

const local = new LocalEmbedder();
export const localEmbedder: Embedder = local;

/** Picks the embedder from settings: OpenAI when a key exists (and not forced local), otherwise the offline one. */
export function getEmbedder(): Embedder {
  const wantOpenAI = config.ai.embeddings === "openai" || (config.ai.embeddings === "auto" && Boolean(config.ai.apiKey));
  if (wantOpenAI && config.ai.apiKey) return new OpenAIEmbedder();
  return local;
}

export function embeddingInfo() {
  const e = getEmbedder();
  return { id: e.id, kind: e.id.startsWith("openai") ? "openai" : "local" } as const;
}
