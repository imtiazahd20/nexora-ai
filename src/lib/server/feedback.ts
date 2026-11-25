import "server-only";
import { randomUUID } from "node:crypto";
import db from "@/lib/server/db";

export const CATEGORIES = ["idea", "bug", "praise"] as const;
export const STATUSES = ["new", "planned", "done"] as const;
export type Person = { id: string; name: string; role: string };

/** Active members of a workspace: the people who can be tagged. */
export async function listPeople(workspaceId: string): Promise<Person[]> {
  return (await db.prepare(
    `SELECT u.id, u.name, m.role FROM memberships m JOIN users u ON u.id = m.user_id
      WHERE m.workspace_id = ? AND u.active = 1 ORDER BY u.name`
  ).all(workspaceId)) as Person[];
}

/** Finds "@Full Name" tags in a message. Longest names first so "@Ann Lee" is not read as "@Ann". */
export function findMentions(text: string, people: Person[]): Person[] {
  const found = new Map<string, Person>();
  const lower = text.toLowerCase();
  for (const p of [...people].sort((a, b) => b.name.length - a.name.length)) {
    const tag = `@${p.name.toLowerCase()}`;
    let i = lower.indexOf(tag);
    while (i >= 0) {
      const before = i === 0 ? " " : lower[i - 1];
      const after = lower[i + tag.length] ?? " ";
      if (/\s|[(\[]/.test(before) && !/[\p{L}\p{N}]/u.test(after)) { found.set(p.id, p); break; }
      i = lower.indexOf(tag, i + 1);
    }
  }
  return [...found.values()];
}

export async function notify(workspaceId: string, userId: string, kind: string, title: string, body = "", link = "feedback") {
  await db.prepare("INSERT INTO notifications (id, workspace_id, user_id, kind, title, body, link, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(randomUUID(), workspaceId, userId, kind, title.slice(0, 200), body.slice(0, 300), link, new Date().toISOString());
}

/** Saves a feedback message and notifies everyone tagged in it (never the author). */
export async function createFeedback(a: { workspaceId: string; userId: string; userName: string; category: string; body: string }) {
  const people = await listPeople(a.workspaceId);
  const mentions = findMentions(a.body, people).filter(p => p.id !== a.userId);
  const id = randomUUID();
  await db.prepare("INSERT INTO feedback (id, workspace_id, user_id, user_name, category, status, body, mentions, created_at) VALUES (?, ?, ?, ?, ?, 'new', ?, ?, ?)")
    .run(id, a.workspaceId, a.userId, a.userName, a.category, a.body, JSON.stringify(mentions.map(p => ({ id: p.id, name: p.name }))), new Date().toISOString());
  for (const p of mentions) await notify(a.workspaceId, p.id, "mention", `${a.userName} tagged you in Product Feedback`, a.body);
  return { id, mentions };
}

/** Adds a reply to a feedback thread. Notifies the thread starter and anyone tagged (never the replier). */
export async function createReply(a: { workspaceId: string; userId: string; userName: string; feedbackId: string; body: string }) {
  const parent = (await db.prepare("SELECT user_id as userId FROM feedback WHERE id = ? AND workspace_id = ?").get(a.feedbackId, a.workspaceId)) as { userId: string } | undefined;
  if (!parent) return null;
  const people = await listPeople(a.workspaceId);
  const mentions = findMentions(a.body, people).filter(p => p.id !== a.userId);
  const id = randomUUID();
  await db.prepare("INSERT INTO feedback_replies (id, workspace_id, feedback_id, user_id, user_name, body, mentions, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(id, a.workspaceId, a.feedbackId, a.userId, a.userName, a.body, JSON.stringify(mentions.map(p => ({ id: p.id, name: p.name }))), new Date().toISOString());
  const tagged = new Set(mentions.map(p => p.id));
  for (const p of mentions) await notify(a.workspaceId, p.id, "mention", `${a.userName} tagged you in a feedback reply`, a.body);
  if (parent.userId !== a.userId && !tagged.has(parent.userId)) await notify(a.workspaceId, parent.userId, "reply", `${a.userName} replied to your feedback`, a.body);
  return { id, mentions };
}

export async function setStatus(workspaceId: string, id: string, status: string) {
  const row = (await db.prepare("SELECT user_id as userId, body FROM feedback WHERE id = ? AND workspace_id = ?").get(id, workspaceId)) as { userId: string; body: string } | undefined;
  if (!row) return false;
  await db.prepare("UPDATE feedback SET status = ? WHERE id = ? AND workspace_id = ?").run(status, id, workspaceId);
  await notify(workspaceId, row.userId, "status", `Your feedback is now "${status}"`, row.body);
  return true;
}

export async function toggleLike(workspaceId: string, id: string, userId: string) {
  const exists = await db.prepare("SELECT 1 FROM feedback WHERE id = ? AND workspace_id = ?").get(id, workspaceId);
  if (!exists) return false;
  const had = await db.prepare("SELECT 1 FROM feedback_likes WHERE feedback_id = ? AND user_id = ?").get(id, userId);
  if (had) await db.prepare("DELETE FROM feedback_likes WHERE feedback_id = ? AND user_id = ?").run(id, userId);
  else await db.prepare("INSERT INTO feedback_likes (feedback_id, user_id) VALUES (?, ?) ON CONFLICT DO NOTHING").run(id, userId);
  return true;
}

export async function listFeedback(workspaceId: string, userId: string) {
  const rows = (await db.prepare(
    `SELECT f.id, f.user_id as userId, f.user_name as userName, f.category, f.status, f.body, f.mentions, f.created_at as createdAt,
            (SELECT COUNT(*) FROM feedback_likes l WHERE l.feedback_id = f.id) as likes,
            (SELECT COUNT(*) FROM feedback_likes l WHERE l.feedback_id = f.id AND l.user_id = ?) as mine
       FROM feedback f WHERE f.workspace_id = ? ORDER BY f.created_at DESC LIMIT 200`
  ).all(userId, workspaceId)) as Record<string, unknown>[];
  const replies = (await db.prepare(
    "SELECT id, feedback_id as feedbackId, user_id as userId, user_name as userName, body, mentions, created_at as createdAt FROM feedback_replies WHERE workspace_id = ? ORDER BY created_at"
  ).all(workspaceId)) as { feedbackId: string; mentions: string }[];
  const byParent = new Map<string, unknown[]>();
  for (const r of replies) byParent.set(r.feedbackId, [...(byParent.get(r.feedbackId) || []), { ...r, feedbackId: undefined, mentions: JSON.parse(r.mentions || "[]") }]);
  return rows.map(r => ({ ...r, likes: Number(r.likes), liked: Number(r.mine) > 0, mine: undefined, mentions: JSON.parse(String(r.mentions || "[]")), replies: byParent.get(String(r.id)) || [] }));
}

export async function listNotifications(workspaceId: string, userId: string) {
  const items = (await db.prepare(
    "SELECT id, kind, title, body, link, read_at as readAt, created_at as createdAt FROM notifications WHERE workspace_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 30"
  ).all(workspaceId, userId)) as { readAt: string | null }[];
  const unread = ((await db.prepare("SELECT COUNT(*) as c FROM notifications WHERE workspace_id = ? AND user_id = ? AND read_at IS NULL").get(workspaceId, userId)) as { c: number }).c;
  return { items, unread: Number(unread) };
}

export async function markRead(workspaceId: string, userId: string, ids?: string[]) {
  const now = new Date().toISOString();
  if (!ids) { await db.prepare("UPDATE notifications SET read_at = ? WHERE workspace_id = ? AND user_id = ? AND read_at IS NULL").run(now, workspaceId, userId); return; }
  for (const id of ids) await db.prepare("UPDATE notifications SET read_at = ? WHERE id = ? AND workspace_id = ? AND user_id = ? AND read_at IS NULL").run(now, id, workspaceId, userId);
}
