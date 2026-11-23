import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/** Guards rule #1 in CLAUDE.md: secrets must never reach browser code. */
function files(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]);
}
const src = path.join(__dirname, "..", "src");

describe("secret handling", () => {
  it("never uses NEXT_PUBLIC_ variables for secrets", () => {
    for (const f of files(src)) expect(fs.readFileSync(f, "utf8"), f).not.toMatch(/NEXT_PUBLIC_\w*(KEY|SECRET|TOKEN)/);
  });
  it("only server-only modules read the API key", () => {
    for (const f of files(src)) {
      const code = fs.readFileSync(f, "utf8");
      if (code.includes("OPENAI_API_KEY") && !f.endsWith(".md")) {
        const isServer = code.includes('import "server-only"');
        const isMessage = !/process\.env\.OPENAI_API_KEY/.test(code);
        expect(isServer || isMessage, f).toBe(true);
      }
    }
  });
  it("client components never import server modules", () => {
    for (const f of files(src)) {
      const code = fs.readFileSync(f, "utf8");
      if (code.startsWith('"use client"')) expect(code, f).not.toMatch(/@\/lib\/server/);
    }
  });
});
