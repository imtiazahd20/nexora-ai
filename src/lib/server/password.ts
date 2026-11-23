import crypto from "node:crypto";

/** Password hashing with scrypt (built into Node, no extra packages). Format: scrypt$<salt>$<hash>. */
const KEY_LEN = 64;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, KEY_LEN).toString("hex");
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, salt, hash] = stored.split("$");
  if (scheme !== "scrypt" || !salt || !hash) return false;
  const expected = Buffer.from(hash, "hex");
  const actual = crypto.scryptSync(password, salt, expected.length);
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

/** Tiny in-memory limiter used to slow down password guessing. */
export class AttemptLimiter {
  private hits = new Map<string, number[]>();
  constructor(private max: number, private windowMs: number) {}
  blocked(key: string, now = Date.now()): boolean {
    const recent = (this.hits.get(key) || []).filter(t => now - t < this.windowMs);
    this.hits.set(key, recent);
    return recent.length >= this.max;
  }
  fail(key: string, now = Date.now()) {
    const recent = (this.hits.get(key) || []).filter(t => now - t < this.windowMs);
    recent.push(now);
    this.hits.set(key, recent);
  }
  reset(key: string) { this.hits.delete(key); }
}
