import "server-only";
import { randomUUID } from "node:crypto";
import db from "@/lib/server/db";

export type MemoryFact = { id: string; fact: string; createdBy: string; createdAt: string };
export const MAX_FACTS = 100;

export async function listFacts(workspaceId: string): Promise<MemoryFact[]> {
  return (await db.prepare("SELECT id, fact, created_by as createdBy, created_at as createdAt FROM company_memory WHERE workspace_id = ? ORDER BY created_at DESC").all(workspaceId)) as MemoryFact[];
}

export async function addFact(workspaceId: string, fact: string, by: string): Promise<MemoryFact | null> {
  const clean = fact.replace(/\s+/g, " ").trim().slice(0, 300);
  if (clean.length < 3) return null;
  const count = (await db.prepare("SELECT COUNT(*) as n FROM company_memory WHERE workspace_id = ?").get(workspaceId)) as { n: number | string };
  if (Number(count.n) >= MAX_FACTS) return null;
  const f = { id: randomUUID(), fact: clean, createdBy: by, createdAt: new Date().toISOString() };
  await db.prepare("INSERT INTO company_memory (id, workspace_id, fact, created_by, created_at) VALUES (?, ?, ?, ?, ?)").run(f.id, workspaceId, f.fact, by, f.createdAt);
  return f;
}

export async function removeFact(workspaceId: string, id: string) {
  await db.prepare("DELETE FROM company_memory WHERE id = ? AND workspace_id = ?").run(id, workspaceId);
}
