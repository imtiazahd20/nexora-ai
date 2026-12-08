/**
 * Roles and permissions. Shared by the server (to enforce) and the browser (to hide buttons the
 * person is not allowed to use). The server is always the one that actually enforces them.
 */
export type Role = "viewer" | "editor" | "admin";

export const ROLES: Role[] = ["viewer", "editor", "admin"];
export const ROLE_RANK: Record<Role, number> = { viewer: 1, editor: 2, admin: 3 };

export const ROLE_LABEL: Record<Role, string> = { viewer: "Viewer", editor: "Editor", admin: "Admin" };
export const ROLE_HELP: Record<Role, string> = {
  viewer: "Can search, chat and read results.",
  editor: "Viewer + upload knowledge, build and run agents, teams and workflows.",
  admin: "Editor + approve actions, connect tools, manage people and see the audit log."
};

export type Permission = "read" | "chat" | "write" | "run" | "approve" | "connect" | "manage";

const MIN_ROLE: Record<Permission, Role> = {
  read: "viewer", chat: "viewer", write: "editor", run: "editor", approve: "admin", connect: "admin", manage: "admin"
};

export function can(role: Role | undefined, permission: Permission): boolean {
  if (!role) return false;
  return ROLE_RANK[role] >= ROLE_RANK[MIN_ROLE[permission]];
}

/** A document's `access` value is the lowest role that may see it (permission-aware search). */
export function canSeeDocument(role: Role, access: string): boolean {
  const need = ROLE_RANK[access as Role] ?? ROLE_RANK.viewer;
  return ROLE_RANK[role] >= need;
}

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as string[]).includes(value);
}

/** The creator and super admin of NEXORA AI. Stays signed in; only this account may sign everyone else out. */
export const SUPER_ADMIN_EMAIL = "imtiaz.ahd20@gmail.com";
export const isSuperAdmin = (email: string | null | undefined) => (email || "").trim().toLowerCase() === SUPER_ADMIN_EMAIL;
