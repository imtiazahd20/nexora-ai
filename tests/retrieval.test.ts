import { describe, expect, it } from "vitest";
import { chunkText } from "@/lib/server/retrieval/chunking";
import { rankPassages, stem, tokenize } from "@/lib/server/retrieval/lexical";

const passages = [
  { documentId: "travel", documentName: "travel-policy.docx", text: "Employees may book economy class flights for trips under 6 hours. Business class requires VP approval. Hotel limit is 180 USD per night." },
  { documentId: "security", documentName: "security-handbook.pdf", text: "All laptops must use full disk encryption. Passwords must be rotated every 90 days. Report phishing within one hour." },
  { documentId: "faq", documentName: "product-faq.txt", text: "The pilot runs for 8 weeks with 40 employees. Support hours are 9am to 6pm. What is the success metric? 30 percent faster answers." },
  { documentId: "notes", documentName: "q3-meeting-notes.md", text: "Sara will finalize the pricing deck by Oct 12. Omar to contact the Salesforce vendor about renewal." }
];

describe("tokenize", () => {
  it("drops stop words and normalizes case", () => {
    expect(tokenize("What is the Hotel limit per night?")).toEqual(["hotel", "limit", "night"]);
  });
  it("keeps non-English letters and numbers", () => {
    expect(tokenize("নীতি policy 90")).toEqual(["নীতি", "policy", "90"]);
  });
  it("stems plurals and verb forms to the same root", () => {
    expect(stem("policies")).toBe(stem("policy"));
    expect(stem("rotated")).toBe(stem("rotate"));
    expect(stem("passwords")).toBe(stem("password"));
  });
});

describe("rankPassages", () => {
  it("returns only the relevant document for a specific question", () => {
    const r = rankPassages("What is the hotel limit per night?", passages);
    expect(r.map(p => p.documentId)).toEqual(["travel"]);
  });
  it("matches across word forms", () => {
    expect(rankPassages("how often should passwords rotate", passages)[0].documentId).toBe("security");
  });
  it("returns nothing when only stop words are given", () => {
    expect(rankPassages("what is the", passages)).toEqual([]);
  });
  it("returns nothing for unrelated questions", () => {
    expect(rankPassages("quantum chromodynamics", passages)).toEqual([]);
  });
  it("limits passages per document", () => {
    const many = Array.from({ length: 5 }, (_, i) => ({ documentId: "a", documentName: "a.txt", text: `hotel limit ${i}` }));
    expect(rankPassages("hotel limit", many, { perDocument: 2 })).toHaveLength(2);
  });
});

describe("chunkText", () => {
  it("keeps short text as one chunk", () => {
    expect(chunkText("  hello   world ")).toEqual(["hello world"]);
  });
  it("returns no chunks for empty text", () => {
    expect(chunkText("   \n\n ")).toEqual([]);
  });
  it("splits long text into bounded, overlapping chunks without losing content", () => {
    const text = Array.from({ length: 60 }, (_, i) => `Sentence number ${i} talks about topic ${i}.`).join(" ");
    const chunks = chunkText(text, 300, 60);
    expect(chunks.length).toBeGreaterThan(5);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(300 + 60 + 2);
    for (let i = 0; i < 60; i++) expect(chunks.some(c => c.includes(`Sentence number ${i} `))).toBe(true);
  });
});
