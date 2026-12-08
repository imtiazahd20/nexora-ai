import { describe, it, expect, vi } from "vitest";
vi.mock("server-only", () => ({}));
process.env.SUPER_ADMIN_EMAIL = "owner@example.test";
vi.mock("next/headers", () => ({ cookies: async () => ({}) }));

describe("daily sign-out", () => {
  it("only the owner account is exempt (case-insensitive)", async () => {
    const { isDailyLogout } = await import("@/lib/server/workspace");
    expect(isDailyLogout("owner@example.test")).toBe(false);
    expect(isDailyLogout(" Owner@Example.test ")).toBe(false);
    expect(isDailyLogout("someone@x.test")).toBe(true);
  });
  it("day starts at 12:00 AM Dhaka time (18:00 UTC)", async () => {
    const { dhakaDayStart } = await import("@/lib/server/workspace");
    expect(new Date(dhakaDayStart(Date.parse("2026-12-08T03:34:00Z"))).toISOString()).toBe("2026-12-07T18:00:00.000Z");
    expect(new Date(dhakaDayStart(Date.parse("2026-12-08T18:00:00Z"))).toISOString()).toBe("2026-12-08T18:00:00.000Z");
    expect(new Date(dhakaDayStart(Date.parse("2026-12-08T17:59:59Z"))).toISOString()).toBe("2026-12-07T18:00:00.000Z");
  });
});

describe("super admin", () => {
  it("is owner@example.test only", async () => {
    const { isSuperAdmin } = await import("@/lib/server/workspace");
    expect(isSuperAdmin("OWNER@example.test")).toBe(true);
    expect(isSuperAdmin("ada@x.test")).toBe(false);
    expect(isSuperAdmin(null)).toBe(false);
  });
});

describe("no setting", () => {
  it("exempts nobody when SUPER_ADMIN_EMAIL is empty", async () => {
    const { isSuperAdmin } = await import("@/lib/server/workspace");
    const keep = process.env.SUPER_ADMIN_EMAIL; process.env.SUPER_ADMIN_EMAIL = "";
    expect(isSuperAdmin("owner@example.test")).toBe(false);
    process.env.SUPER_ADMIN_EMAIL = keep;
  });
});

describe("super admin protection", () => {
  it("only the super admin may touch the super admin, and never demote it", async () => {
    const { superAdminChangeBlocked: b } = await import("@/lib/server/workspace");
    expect(b("ada@x.test", "owner@example.test", { role: "viewer" })?.status).toBe(403);
    expect(b("ada@x.test", "owner@example.test", { active: false })?.status).toBe(403);
    expect(b("owner@example.test", "owner@example.test", { role: "viewer" })?.status).toBe(409);
    expect(b("owner@example.test", "owner@example.test", { remove: true })?.status).toBe(409);
    expect(b("owner@example.test", "owner@example.test", { role: "admin" })).toBeNull();
    expect(b("ada@x.test", "bob@x.test", { role: "viewer" })).toBeNull();
  });
});
