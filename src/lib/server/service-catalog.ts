import "server-only";
import { randomUUID } from "node:crypto";
import db from "@/lib/server/db";
import { HttpError } from "@/lib/server/http";
import { TICKET_CATEGORIES, TICKET_PRIORITIES } from "@/lib/server/tickets";

export type CatalogField = { label: string; required: boolean };
export type CatalogItem = { id: string; name: string; description: string; category: string; priority: string; fields: CatalogField[]; builtin: boolean };

/** Starter items every workspace sees until an admin adds its own. */
export const STARTER_ITEMS: CatalogItem[] = [
  { id: "starter-equipment", name: "Request a laptop or equipment", description: "New or replacement equipment.", category: "it", priority: "normal", builtin: true,
    fields: [{ label: "What do you need?", required: true }, { label: "Why do you need it?", required: true }, { label: "Needed by", required: false }] },
  { id: "starter-access", name: "Software or system access", description: "Ask for access to a tool or system.", category: "it", priority: "normal", builtin: true,
    fields: [{ label: "System or tool", required: true }, { label: "Level of access", required: true }, { label: "Reason", required: true }] },
  { id: "starter-expense", name: "Expense reimbursement", description: "Claim back money you spent for work.", category: "finance", priority: "normal", builtin: true,
    fields: [{ label: "Amount", required: true }, { label: "What was it for?", required: true }, { label: "Date of purchase", required: false }] },
  { id: "starter-hr", name: "Leave or HR question", description: "Leave, pay slips, policies and similar questions.", category: "hr", priority: "normal", builtin: true,
    fields: [{ label: "Your question", required: true }] },
  { id: "starter-facilities", name: "Office or desk problem", description: "Something broken or missing in the office.", category: "facilities", priority: "normal", builtin: true,
    fields: [{ label: "Where is it?", required: true }, { label: "What is the problem?", required: true }] }
];

export const MAX_ITEMS = 30;

export async function listCatalog(workspaceId: string): Promise<CatalogItem[]> {
  const rows = (await db.prepare("SELECT id, name, description, category, priority, fields FROM service_catalog WHERE workspace_id = ? ORDER BY created_at").all(workspaceId)) as
    { id: string; name: string; description: string; category: string; priority: string; fields: string }[];
  if (!rows.length) return STARTER_ITEMS;
  return rows.map(r => ({ ...r, builtin: false, fields: (() => { try { return JSON.parse(r.fields) as CatalogField[]; } catch { return []; } })() }));
}

export function cleanFields(fields: CatalogField[]): CatalogField[] {
  const out = fields.map(f => ({ label: f.label.trim().slice(0, 80), required: Boolean(f.required) })).filter(f => f.label);
  if (!out.length) throw new HttpError("Add at least one question for the person to answer.", 400);
  if (out.length > 8) throw new HttpError("Use at most 8 questions per request type.", 400);
  return out;
}

export async function addItem(ctx: { workspaceId: string; userName: string }, a: { name: string; description: string; category: string; priority: string; fields: CatalogField[] }) {
  if (!(TICKET_CATEGORIES as readonly string[]).includes(a.category)) throw new HttpError("Choose a team.", 400);
  if (!(TICKET_PRIORITIES as readonly string[]).includes(a.priority)) throw new HttpError("Choose a priority.", 400);
  const fields = cleanFields(a.fields);
  const n = ((await db.prepare("SELECT COUNT(*) as n FROM service_catalog WHERE workspace_id = ?").get(ctx.workspaceId)) as { n: number | string }).n;
  if (Number(n) >= MAX_ITEMS) throw new HttpError(`At most ${MAX_ITEMS} request types.`, 409);
  const id = randomUUID();
  await db.prepare("INSERT INTO service_catalog (id, workspace_id, name, description, category, priority, fields, created_by_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(id, ctx.workspaceId, a.name.trim(), a.description.trim(), a.category, a.priority, JSON.stringify(fields), ctx.userName, new Date().toISOString());
  return id;
}

export async function removeItem(workspaceId: string, id: string) {
  const r = await db.prepare("DELETE FROM service_catalog WHERE id = ? AND workspace_id = ?").run(id, workspaceId);
  if (!r.changes) throw new HttpError("Request type not found.", 404);
}

/** Checks the answers against the request type and turns them into the ticket text. */
export function composeRequest(item: CatalogItem, answers: Record<string, string>) {
  const lines: string[] = [];
  for (const f of item.fields) {
    const v = (answers[f.label] || "").trim().slice(0, 1000);
    if (f.required && !v) throw new HttpError(`Please answer: ${f.label}`, 400);
    if (v) lines.push(`${f.label}: ${v}`);
  }
  return lines.join("\n");
}
