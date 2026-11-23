import { describe, expect, it } from "vitest";
import { cosine, fromBuffer, localEmbed, toBuffer } from "@/lib/server/retrieval/embeddings";
import { fuseRankings } from "@/lib/server/retrieval/hybrid";

const travel = "Hotels are capped at 180 USD per night for lodging. Economy flights for trips under 6 hours.";
const security = "All laptops must use full disk encryption. Passwords must be rotated every 90 days.";
const pilot = "The pilot runs for 8 weeks with 40 employees in the Dhaka office.";

describe("local meaning embeddings", () => {
  it("matches a question to the passage with the same meaning even with no shared words", () => {
    const q = localEmbed("How much can I spend on accommodation when I travel?");
    expect(cosine(q, localEmbed(travel))).toBeGreaterThan(cosine(q, localEmbed(security)));
    expect(cosine(q, localEmbed(travel))).toBeGreaterThan(cosine(q, localEmbed(pilot)));
  });
  it("understands synonyms for security topics", () => {
    const q = localEmbed("Is our credential policy strong against phishing?");
    expect(cosine(q, localEmbed(security))).toBeGreaterThan(cosine(q, localEmbed(travel)));
  });
  it("produces unit-length vectors and survives a database round trip", () => {
    const v = localEmbed(travel);
    expect(Math.abs(cosine(v, v) - 1)).toBeLessThan(1e-5);
    const back = fromBuffer(toBuffer(v));
    expect(cosine(v, back)).toBeGreaterThan(0.9999);
  });
});

describe("hybrid fusion", () => {
  const item = (id: string) => ({ chunkId: id });
  it("ranks a passage found by both methods above one found by only one", () => {
    const out = fuseRankings([item("a"), item("b")], [item("c"), item("a")]);
    expect(out[0].chunkId).toBe("a");
    expect(out[0].via).toBe("both");
    expect(out.find(o => o.chunkId === "b")?.via).toBe("keyword");
    expect(out.find(o => o.chunkId === "c")?.via).toBe("meaning");
  });
  it("handles empty inputs", () => {
    expect(fuseRankings([], [])).toEqual([]);
    expect(fuseRankings([item("x")], [])[0].via).toBe("keyword");
  });
});
