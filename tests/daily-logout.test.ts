import { describe, it, expect, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({}) }));

describe("daily sign-out", () => {
  it("only the owner account is exempt (case-insensitive)", async () => {
    const { isDailyLogout } = await import("@/lib/server/workspace");
    expect(isDailyLogout("imtiaz.ahd20@gmail.com")).toBe(false);
    expect(isDailyLogout(" Imtiaz.Ahd20@Gmail.com ")).toBe(false);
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
  it("is imtiaz.ahd20@gmail.com only", async () => {
    const { isSuperAdmin } = await import("@/lib/permissions");
    expect(isSuperAdmin("IMTIAZ.ahd20@gmail.com")).toBe(true);
    expect(isSuperAdmin("ada@x.test")).toBe(false);
    expect(isSuperAdmin(null)).toBe(false);
  });
});
