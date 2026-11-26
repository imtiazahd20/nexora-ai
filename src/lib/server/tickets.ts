import "server-only";
import { randomUUID } from "node:crypto";
import db from "@/lib/server/db";
import { notify } from "@/lib/server/feedback";
import { can } from "@/lib/permissions";

export const TICKET_CATEGORIES = ["it", "hr", "finance", "facilities", "general"] as const;
export const TICKET_STATUSES = ["open", "in_progress", "resolved"] as const;
export const TICKET_PRIORITIES = ["low", "normal", "high"] as const;

type Who = { workspaceId: string; userId: string; userName: string; role: string };
export type TicketReply = { id: string; userId: string; userName: string; body: string; createdAt: string };
export type Ticket = {
  id: string; userId: string; userName: string; category: string; subject: string; body: string; status: string; priority: string;
  suggestion: string; createdAt: string; updatedAt: string; replies: TicketReply[];
};

/** Support staff (editors and admins) handle tickets; everyone else only sees their own. */
export const isStaff = (role: string) => can(role as never, "write");

export async function createTicket(who: Who, a: { category: string; subject: string; body: string; priority: string }) {
  const id = randomUUID(); const now = new Date().toISOString();
  await db.prepare("INSERT INTO tickets (id, workspace_id, user_id, user_name, category, subject, body, status, priority, suggestion, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, '', ?, ?)")
    .run(id, who.workspaceId, who.userId, who.userName, a.category, a.subject, a.body, a.priority, now, now);
  const staff = (await db.prepare("SELECT u.id FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = ? AND u.active = 1 AND m.role IN ('editor','admin') AND u.id != ?").all(who.workspaceId, who.userId)) as { id: string }[];
  for (const s of staff) await notify(who.workspaceId, s.id, "ticket", `New ${a.category.toUpperCase()} ticket from ${who.userName}`, a.subject, "tickets");
  return id;
}

export async function saveSuggestion(workspaceId: string, id: string, text: string) {
  await db.prepare("UPDATE tickets SET suggestion = ? WHERE id = ? AND workspace_id = ?").run(text.slice(0, 4000), id, workspaceId);
}

export async function listTickets(who: Who): Promise<Ticket[]> {
  const staff = isStaff(who.role);
  const rows = (await db.prepare(
    `SELECT id, user_id as userId, user_name as userName, category, subject, body, status, priority, suggestion, created_at as createdAt, updated_at as updatedAt
       FROM tickets WHERE workspace_id = ? ${staff ? "" : "AND user_id = ?"} ORDER BY CASE status WHEN 'resolved' THEN 1 ELSE 0 END, updated_at DESC LIMIT 200`
  ).all(...(staff ? [who.workspaceId] : [who.workspaceId, who.userId]))) as Omit<Ticket, "replies">[];
  if (!rows.length) return [];
  const replies = (await db.prepare("SELECT id, ticket_id as ticketId, user_id as userId, user_name as userName, body, created_at as createdAt FROM ticket_replies WHERE workspace_id = ? ORDER BY created_at").all(who.workspaceId)) as (TicketReply & { ticketId: string })[];
  return rows.map(t => ({ ...t, replies: replies.filter(r => r.ticketId === t.id).map(({ ticketId: _t, ...r }) => r) }));
}

async function getTicket(who: Who, id: string) {
  const t = (await db.prepare("SELECT id, user_id as userId, subject, status FROM tickets WHERE id = ? AND workspace_id = ?").get(id, who.workspaceId)) as { id: string; userId: string; subject: string; status: string } | undefined;
  if (!t) return null;
  return isStaff(who.role) || t.userId === who.userId ? t : null;
}

/** A reply from staff notifies the requester; a reply from the requester notifies staff who already joined the thread. */
export async function addReply(who: Who, id: string, body: string) {
  const t = await getTicket(who, id);
  if (!t) return false;
  const now = new Date().toISOString();
  await db.prepare("INSERT INTO ticket_replies (id, ticket_id, workspace_id, user_id, user_name, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(randomUUID(), id, who.workspaceId, who.userId, who.userName, body, now);
  await db.prepare("UPDATE tickets SET updated_at = ? WHERE id = ?").run(now, id);
  const targets = new Set<string>();
  if (t.userId !== who.userId) targets.add(t.userId);
  const joined = (await db.prepare("SELECT DISTINCT user_id as userId FROM ticket_replies WHERE ticket_id = ?").all(id)) as { userId: string }[];
  for (const j of joined) if (j.userId !== who.userId) targets.add(j.userId);
  for (const u of targets) await notify(who.workspaceId, u, "ticket", `${who.userName} replied on "${t.subject.slice(0, 60)}"`, body, "tickets");
  return true;
}

export async function setTicketStatus(who: Who, id: string, status: string) {
  if (!isStaff(who.role)) return false;
  const t = await getTicket(who, id);
  if (!t) return false;
  await db.prepare("UPDATE tickets SET status = ?, updated_at = ? WHERE id = ?").run(status, new Date().toISOString(), id);
  if (t.userId !== who.userId && t.status !== status) await notify(who.workspaceId, t.userId, "ticket", `Your ticket is now ${status.replace("_", " ")}`, t.subject, "tickets");
  return true;
}
