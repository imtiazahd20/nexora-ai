import "server-only";
import db from "@/lib/server/db";
import { allowedModels } from "@/lib/server/config";
import { parseTerms, type DlpMode } from "@/lib/server/guardrails";

export type WorkspaceSettings = { brandVoice: string; model: string; blockedTerms: string; dlpMode: DlpMode; approvedTemplates: string };

export async function getSettings(workspaceId: string): Promise<WorkspaceSettings & { terms: string[] }> {
  const row = (await db.prepare("SELECT brand_voice as brandVoice, model, blocked_terms as blockedTerms, dlp_mode as dlpMode, approved_templates as approvedTemplates FROM workspace_settings WHERE workspace_id = ?").get(workspaceId)) as Partial<WorkspaceSettings> | undefined;
  const model = row?.model && allowedModels().includes(row.model) ? row.model : "";
  const blockedTerms = row?.blockedTerms || "";
  const dlpMode = (["warn", "block"].includes(row?.dlpMode || "") ? row?.dlpMode : "off") as DlpMode;
  return { brandVoice: row?.brandVoice || "", model, blockedTerms, terms: parseTerms(blockedTerms), dlpMode, approvedTemplates: row?.approvedTemplates || "" };
}

export async function saveSettings(workspaceId: string, s: WorkspaceSettings) {
  const now = new Date().toISOString();
  await db.prepare("INSERT INTO workspace_settings (workspace_id, brand_voice, model, blocked_terms, dlp_mode, approved_templates, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (workspace_id) DO UPDATE SET brand_voice = excluded.brand_voice, model = excluded.model, blocked_terms = excluded.blocked_terms, dlp_mode = excluded.dlp_mode, approved_templates = excluded.approved_templates, updated_at = excluded.updated_at")
    .run(workspaceId, s.brandVoice, s.model, s.blockedTerms, s.dlpMode, s.approvedTemplates, now);
}
