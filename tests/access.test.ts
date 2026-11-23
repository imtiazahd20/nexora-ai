import { describe, expect, it } from "vitest";
import { can, canSeeDocument, isRole, ROLE_RANK } from "@/lib/permissions";
import { AttemptLimiter, hashPassword, verifyPassword } from "@/lib/server/password";

describe("roles and permissions", () => {
  it("lets viewers read and chat but not change things", () => {
    expect(can("viewer", "read")).toBe(true);
    expect(can("viewer", "chat")).toBe(true);
    expect(can("viewer", "write")).toBe(false);
    expect(can("viewer", "run")).toBe(false);
  });
  it("lets editors build and run but not approve or manage", () => {
    expect(can("editor", "write")).toBe(true);
    expect(can("editor", "run")).toBe(true);
    expect(can("editor", "approve")).toBe(false);
    expect(can("editor", "connect")).toBe(false);
    expect(can("editor", "manage")).toBe(false);
  });
  it("lets admins do everything", () => {
    for (const p of ["read", "chat", "write", "run", "approve", "connect", "manage"] as const) expect(can("admin", p)).toBe(true);
  });
  it("denies when there is no role", () => expect(can(undefined, "read")).toBe(false));
  it("hides documents above a person's role", () => {
    expect(canSeeDocument("viewer", "viewer")).toBe(true);
    expect(canSeeDocument("viewer", "admin")).toBe(false);
    expect(canSeeDocument("editor", "editor")).toBe(true);
    expect(canSeeDocument("editor", "admin")).toBe(false);
    expect(canSeeDocument("admin", "admin")).toBe(true);
  });
  it("validates role names", () => {
    expect(isRole("admin")).toBe(true);
    expect(isRole("superuser")).toBe(false);
    expect(ROLE_RANK.admin).toBeGreaterThan(ROLE_RANK.editor);
  });
});

describe("passwords", () => {
  it("verifies the right password and rejects the wrong one", () => {
    const h = hashPassword("correct horse battery");
    expect(h.startsWith("scrypt$")).toBe(true);
    expect(h).not.toContain("correct horse");
    expect(verifyPassword("correct horse battery", h)).toBe(true);
    expect(verifyPassword("wrong password", h)).toBe(false);
  });
  it("salts every hash differently", () => expect(hashPassword("same")).not.toBe(hashPassword("same")));
  it("rejects malformed hashes", () => expect(verifyPassword("x", "garbage")).toBe(false));
  it("throttles repeated failures and recovers", () => {
    const l = new AttemptLimiter(3, 1000);
    for (let i = 0; i < 3; i++) { expect(l.blocked("a", 0)).toBe(false); l.fail("a", 0); }
    expect(l.blocked("a", 500)).toBe(true);
    expect(l.blocked("b", 500)).toBe(false);
    expect(l.blocked("a", 2000)).toBe(false);
  });
});
