import "server-only";
import { z } from "zod";

/** Steps the AI may propose. Actions that change other systems are never drafted: a person adds those on purpose. */
export const draftStepSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("retrieve"), name: z.string().trim().max(80).optional() }),
  z.object({ type: z.literal("ai"), name: z.string().trim().max(80).optional(), instruction: z.string().trim().min(3).max(2000) }),
  z.object({ type: z.literal("condition"), name: z.string().trim().max(80).optional(), field: z.enum(["input", "last"]), operator: z.enum(["contains", "not_contains", "is_empty", "not_empty"]), value: z.string().trim().max(200).optional(), otherwise: z.enum(["skip", "stop"]) }),
  z.object({ type: z.literal("approval"), name: z.string().trim().max(80).optional(), message: z.string().trim().min(3).max(500) })
]);
export type DraftStep = z.infer<typeof draftStepSchema>;

export const DRAFT_PROMPT =
  "You design simple business automations. Turn the person's description into 1 to 8 steps and answer with ONLY a JSON object, no commentary: " +
  '{"name": string, "steps": Step[]}. Step is one of: ' +
  '{"type":"retrieve"} (search the company knowledge hub using the run input); ' +
  '{"type":"ai","name":string,"instruction":string} (the AI does a task using the input, knowledge found and earlier steps); ' +
  '{"type":"condition","field":"input"|"last","operator":"contains"|"not_contains"|"is_empty"|"not_empty","value":string,"otherwise":"skip"|"stop"} (checks text, and skips the next step or stops the run if not met; a condition must be followed by at least one more step); ' +
  '{"type":"approval","message":string} (a person must approve before continuing). ' +
  "Put an approval step before anything that is sent or published. Never invent other step types. Keep names short.";

/** Pulls the JSON object out of a model reply and keeps only valid steps. Returns an error message when nothing usable came back. */
export function parseDraft(reply: string): { name: string; steps: DraftStep[] } | { error: string } {
  const start = reply.indexOf("{"); const end = reply.lastIndexOf("}");
  if (start < 0 || end <= start) return { error: "The AI did not return a plan. Try describing it again with more detail." };
  let raw: unknown;
  try { raw = JSON.parse(reply.slice(start, end + 1)); } catch { return { error: "The AI plan was not readable. Try again." }; }
  const obj = raw as { name?: unknown; steps?: unknown };
  if (!Array.isArray(obj.steps)) return { error: "The AI did not suggest any steps. Try again." };
  const steps: DraftStep[] = [];
  for (const s of obj.steps.slice(0, 8)) { const p = draftStepSchema.safeParse(s); if (p.success) steps.push(p.data); }
  // A condition at the very end has nothing to guard, so drop it.
  while (steps.length && steps[steps.length - 1].type === "condition") steps.pop();
  if (!steps.length) return { error: "The AI did not suggest any usable steps. Try again." };
  return { name: String(obj.name || "").trim().slice(0, 80), steps };
}
