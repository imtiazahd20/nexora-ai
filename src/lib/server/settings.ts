import "server-only";
import db from "@/lib/server/db";
import { allowedModels } from "@/lib/server/config";
import { parseTerms, type DlpMode } from "@/lib/server/guardrails";

export type WorkspaceSettings = { brandVoice: string; model: string; blockedTerms: string; dlpMode: DlpMode; approvedTemplates: string };

export async function getSettings(workspaceId: string): Promise<WorkspaceSettings & { terms: string[]; promptExtras: string }> {
  const row = (await db.prepare("SELECT brand_voice as brandVoice, model, blocked_terms as blockedTerms, dlp_mode as dlpMode, approved_templates as approvedTemplates FROM workspace_settings WHERE workspace_id = ?").get(workspaceId)) as Partial<WorkspaceSettings> | undefined;
  const model = row?.model && allowedModels().includes(row.model) ? row.model : "";
  const blockedTerms = row?.blockedTerms || "";
  const dlpMode = (["warn", "block"].includes(row?.dlpMode || "") ? row?.dlpMode : "off") as DlpMode;
  const facts = (await db.prepare("SELECT fact FROM company_memory WHERE workspace_id = ? ORDER BY created_at LIMIT 100").all(workspaceId)) as { fact: string }[];
  const approvedTemplates = row?.approvedTemplates || "";
  // Company Memory facts ride along with the approved templates in every prompt.
  const promptExtras = [approvedTemplates.trim(), facts.length ? `COMPANY MEMORY (facts the company wants every answer to respect):\n${facts.map(f => `- ${f.fact}`).join("\n")}` : ""].filter(Boolean).join("\n\n");
  return { brandVoice: row?.brandVoice || "", model, blockedTerms, terms: parseTerms(blockedTerms), dlpMode, approvedTemplates, promptExtras };
}

export async function saveSettings(workspaceId: string, s: WorkspaceSettings) {
  const now = new Date().toISOString();
  await db.prepare("INSERT INTO workspace_settings (workspace_id, brand_voice, model, blocked_terms, dlp_mode, approved_templates, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (workspace_id) DO UPDATE SET brand_voice = excluded.brand_voice, model = excluded.model, blocked_terms = excluded.blocked_terms, dlp_mode = excluded.dlp_mode, approved_templates = excluded.approved_templates, updated_at = excluded.updated_at")
    .run(workspaceId, s.brandVoice, s.model, s.blockedTerms, s.dlpMode, s.approvedTemplates, now);
}
