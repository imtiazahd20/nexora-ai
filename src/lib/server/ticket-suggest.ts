import "server-only";
import { buildMessages, getModel } from "@/lib/server/ai";
import { retriever } from "@/lib/server/retrieval";
import { saveSuggestion } from "@/lib/server/tickets";
import type { getSettings } from "@/lib/server/settings";

const SUGGEST_SYSTEM = "You are the internal service desk assistant. An employee has raised a request. Suggest a short, practical answer using ONLY the reference excerpts. " +
  "If the excerpts do not cover it, reply exactly: No matching policy or guide was found. A person will pick this up. Never invent policies, links or contact details.";

type Who = { workspaceId: string; userId: string; role: string };

/** Best effort: the person gets an instant suggested answer from company knowledge. A failure never blocks the ticket. */
export async function suggestForTicket(ctx: Who, settings: Awaited<ReturnType<typeof getSettings>>, id: string, subject: string, body: string) {
  let suggestion = "";
  try {
    const model = getModel(settings.model, { workspaceId: ctx.workspaceId, userId: ctx.userId, feature: "chat" }, settings.terms);
    const prompt = `${subject}\n${body}`;
    const context = await retriever.search({ workspaceId: ctx.workspaceId, role: ctx.role as never, query: prompt });
    suggestion = context.length ? await model.complete(buildMessages({ system: SUGGEST_SYSTEM, prompt, context, brandVoice: settings.brandVoice, templates: settings.promptExtras, blockedTerms: settings.terms })) : "";
    if (suggestion) await saveSuggestion(ctx.workspaceId, id, suggestion);
  } catch (e) { console.error("[tickets] suggestion failed", e instanceof Error ? e.message : e); }
  return suggestion;
}
