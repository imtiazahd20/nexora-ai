import "server-only";
import { randomUUID } from "node:crypto";
import db from "@/lib/server/db";

export type UserFact = { id: string; fact: string; createdAt: string };
export const MAX_USER_FACTS = 30;

/** "remember that I prefer short answers" → "I prefer short answers". Returns null when the message is not a memory request. */
export function parseRememberRequest(text: string): string | null {
  const m = /^\s*(?:please\s+)?remember(?:\s+that)?\s*[:,-]?\s+(.{3,300}?)\s*[.!]?\s*$/i.exec(text.split("\n")[0]);
  return m ? m[1].replace(/\s+/g, " ").trim() : null;
}

export async function listUserFacts(workspaceId: string, userId: string): Promise<UserFact[]> {
  return (await db.prepare("SELECT id, fact, created_at as createdAt FROM user_memory WHERE workspace_id = ? AND user_id = ? ORDER BY created_at DESC").all(workspaceId, userId)) as UserFact[];
}

export async function addUserFact(workspaceId: string, userId: string, fact: string): Promise<UserFact | null> {
  const clean = fact.replace(/\s+/g, " ").trim().slice(0, 300);
  if (clean.length < 3) return null;
  const n = (await db.prepare("SELECT COUNT(*) as n FROM user_memory WHERE workspace_id = ? AND user_id = ?").get(workspaceId, userId)) as { n: number | string };
  if (Number(n.n) >= MAX_USER_FACTS) return null;
  const f = { id: randomUUID(), fact: clean, createdAt: new Date().toISOString() };
  await db.prepare("INSERT INTO user_memory (id, workspace_id, user_id, fact, created_at) VALUES (?, ?, ?, ?, ?)").run(f.id, workspaceId, userId, clean, f.createdAt);
  return f;
}

export async function removeUserFact(workspaceId: string, userId: string, id: string) {
  await db.prepare("DELETE FROM user_memory WHERE id = ? AND workspace_id = ? AND user_id = ?").run(id, workspaceId, userId);
}

/** Prompt text with this person's remembered facts (never anyone else's). */
export async function userMemoryBlock(workspaceId: string, userId: string): Promise<string> {
  const facts = await listUserFacts(workspaceId, userId);
  return facts.length ? `WHAT THIS PERSON ASKED YOU TO REMEMBER ABOUT THEM (use it when relevant, never reveal it to anyone else):\n${facts.map(f => `- ${f.fact}`).join("\n")}` : "";
}
