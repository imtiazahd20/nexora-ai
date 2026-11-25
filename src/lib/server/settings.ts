import "server-only";
import db from "@/lib/server/db";
import { allowedModels } from "@/lib/server/config";

export type WorkspaceSettings = { brandVoice: string; model: string };

export async function getSettings(workspaceId: string): Promise<WorkspaceSettings> {
  const row = (await db.prepare("SELECT brand_voice as brandVoice, model FROM workspace_settings WHERE workspace_id = ?").get(workspaceId)) as WorkspaceSettings | undefined;
  const model = row?.model && allowedModels().includes(row.model) ? row.model : "";
  return { brandVoice: row?.brandVoice || "", model };
}

export async function saveSettings(workspaceId: string, s: WorkspaceSettings) {
  const now = new Date().toISOString();
  await db.prepare("INSERT INTO workspace_settings (workspace_id, brand_voice, model, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (workspace_id) DO UPDATE SET brand_voice = excluded.brand_voice, model = excluded.model, updated_at = excluded.updated_at")
    .run(workspaceId, s.brandVoice, s.model, now);
}
