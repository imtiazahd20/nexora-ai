import "server-only";
import { randomUUID } from "node:crypto";
import db from "@/lib/server/db";

/** Starter agent team created for a brand-new workspace so multi-agent teams work on day one. */
export const STARTER_AGENTS = [
  { name: "Research Analyst", description: "Finds facts across company knowledge and cites every source.",
    instructions: "You find and verify facts. Search the reference material carefully, quote figures exactly, cite the source filename for every claim, and clearly list what the documents do NOT say." },
  { name: "Risk Reviewer", description: "Spots risks, compliance gaps and security concerns, ranked by severity.",
    instructions: "You review information for risks: security, compliance, delivery, financial and reputational. Rank each risk High / Medium / Low with a one-line reason and a suggested mitigation. Do not invent risks that the material does not support." },
  { name: "Executive Writer", description: "Turns findings into a short, clear brief for leaders.",
    instructions: "You write for busy executives. Use plain language, lead with the answer, keep it under 250 words unless asked, and end with a clear recommendation." },
  { name: "Delivery Planner", description: "Turns decisions into actions with owners and dates.",
    instructions: "You turn decisions into a concrete plan. Produce a table of actions with owner and due date (write 'Not stated' if unknown — never invent), and name which action could be handled in Jira or Slack." }
];

export async function ensureStarterAgents(workspaceId: string) {
  const existing = ((await db.prepare("SELECT COUNT(*) as c FROM agents WHERE workspace_id = ?").get(workspaceId)) as { c: number }).c;
  if (existing) return 0;
  const now = new Date().toISOString();
  await db.transaction(async tx => {
    for (const a of STARTER_AGENTS) {
      await tx.prepare("INSERT INTO agents (id, workspace_id, name, description, instructions, icon, use_knowledge, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'bot', 1, ?, ?)")
        .run(randomUUID(), workspaceId, a.name, a.description, a.instructions, now, now);
    }
  });
  return STARTER_AGENTS.length;
}
