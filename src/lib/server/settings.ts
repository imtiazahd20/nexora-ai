import "server-only";
import db from "@/lib/server/db";
import { allowedModels, config } from "@/lib/server/config";
import { parseTerms, type DlpMode } from "@/lib/server/guardrails";

export type WorkspaceSettings = { brandVoice: string; model: string; blockedTerms: string; dlpMode: DlpMode; approvedTemplates: string; routing?: "off" | "auto" };

export async function getSettings(workspaceId: string): Promise<WorkspaceSettings & { terms: string[]; promptExtras: string }> {
  const row = (await db.prepare("SELECT brand_voice as brandVoice, model, blocked_terms as blockedTerms, dlp_mode as dlpMode, approved_templates as approvedTemplates, routing FROM workspace_settings WHERE workspace_id = ?").get(workspaceId)) as Partial<WorkspaceSettings> | undefined;
  const model = row?.model && allowedModels().includes(row.model) ? row.model : "";
  const blockedTerms = row?.blockedTerms || "";
  const dlpMode = (["warn", "block"].includes(row?.dlpMode || "") ? row?.dlpMode : "off") as DlpMode;
  const facts = (await db.prepare("SELECT fact FROM company_memory WHERE workspace_id = ? ORDER BY created_at LIMIT 100").all(workspaceId)) as { fact: string }[];
  const approvedTemplates = row?.approvedTemplates || "";
  // Company Memory facts ride along with the approved templates in every prompt.
  const promptExtras = [approvedTemplates.trim(), facts.length ? `COMPANY MEMORY (facts the company wants every answer to respect):\n${facts.map(f => `- ${f.fact}`).join("\n")}` : ""].filter(Boolean).join("\n\n");
  return { brandVoice: row?.brandVoice || "", model, routing: (row?.routing === "auto" ? "auto" : "off") as "off" | "auto", blockedTerms, terms: parseTerms(blockedTerms), dlpMode, approvedTemplates, promptExtras };
}

export async function saveSettings(workspaceId: string, s: WorkspaceSettings) {
  const now = new Date().toISOString();
  await db.prepare("INSERT INTO workspace_settings (workspace_id, brand_voice, model, blocked_terms, dlp_mode, approved_templates, routing, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (workspace_id) DO UPDATE SET brand_voice = excluded.brand_voice, model = excluded.model, blocked_terms = excluded.blocked_terms, dlp_mode = excluded.dlp_mode, approved_templates = excluded.approved_templates, routing = excluded.routing, updated_at = excluded.updated_at")
    .run(workspaceId, s.brandVoice, s.model, s.blockedTerms, s.dlpMode, s.approvedTemplates, s.routing === "auto" ? "auto" : "off", now);
}

const HARD = /\b(analy[sz]e|compare|report|chart|forecast|summari[sz]e|explain|plan|strategy|review|audit|draft|write|translate|calculate)\b/i;

/**
 * Smart routing: when an admin turns it on, short, simple requests go to the lighter, faster model and
 * bigger or analytical ones keep the workspace model. Returns the model name to use ("" = default).
 */
export function routeModel(settings: { model: string; routing?: string }, text: string, opts: { heavy?: boolean } = {}): string {
  if (settings.routing !== "auto" || opts.heavy) return settings.model;
  const light = config.ai.fallbackModel;
  if (!light || !allowedModels().includes(light)) return settings.model;
  const simple = text.trim().length <= 160 && !HARD.test(text);
  return simple ? light : settings.model;
}
