import { describe, expect, it } from "vitest";
import { cosine, hybridRank, lexicalScore, tokenize, wordSimilarity } from "@/lib/mind/rank";

const doc = (id: string, label: string, summary = "", extra: Partial<{ tags: string[]; importance: number; pinned: boolean; embedding: number[] | null }> = {}) => ({
  id,
  label,
  summary,
  tags: extra.tags ?? [],
  importance: extra.importance ?? 3,
  pinned: extra.pinned ?? false,
  embedding: extra.embedding ?? null,
});

describe("tokenize", () => {
  it("lowercases, strips stopwords and light-stems", () => {
    expect(tokenize("The Chatbots are LEARNING memories")).toEqual(["chatbot", "learn", "memory"]);
  });
  it("strips accents", () => {
    expect(tokenize("Café crème")).toEqual(["cafe", "creme"]);
  });
});

describe("wordSimilarity", () => {
  it("tolerates typos in names", () => {
    expect(wordSimilarity("samual", "Samuel")).toBeGreaterThan(0.35);
  });
  it("matches a label inside a longer query", () => {
    expect(wordSimilarity("tell me about rust please", "Rust")).toBeGreaterThan(0.5);
  });
  it("is low for unrelated words", () => {
    expect(wordSimilarity("banana", "Kubernetes")).toBeLessThan(0.2);
  });
});

describe("cosine", () => {
  it("is 1 for identical and 0 for orthogonal vectors", () => {
    expect(cosine([1, 2, 3], [1, 2, 3])).toBeCloseTo(1);
    expect(cosine([1, 0], [0, 1])).toBeCloseTo(0);
    expect(cosine([0, 0], [1, 1])).toBe(0);
  });
});

describe("lexicalScore", () => {
  it("weights label > tags > summary", () => {
    const q = tokenize("coffee");
    expect(lexicalScore(q, { label: "Coffee", summary: "", tags: [] })).toBe(3);
    expect(lexicalScore(q, { label: "Drinks", summary: "", tags: ["coffee"] })).toBe(2);
    expect(lexicalScore(q, { label: "Morning", summary: "Has coffee daily", tags: [] })).toBe(1);
  });
});

describe("hybridRank", () => {
  const docs = [
    doc("a", "Mindmahp", "Chat bot with a mindmap memory", { tags: ["ai"] }),
    doc("b", "Coffee", "Prefers dark roast in the morning", { tags: ["drinks"] }),
    doc("c", "Samuel", "The user, builds bots", { importance: 5 }),
  ];

  it("ranks lexical matches first", () => {
    const hits = hybridRank(docs, "chatbot memory", null, 3);
    expect(hits[0].doc.id).toBe("a");
  });

  it("finds fuzzy label matches", () => {
    expect(hybridRank(docs, "samual", null, 3)[0].doc.id).toBe("c");
  });

  it("uses embeddings when present", () => {
    const withVecs = [
      doc("x", "Alpha", "", { embedding: [1, 0, 0] }),
      doc("y", "Beta", "", { embedding: [0, 1, 0] }),
    ];
    expect(hybridRank(withVecs, "zzz", [0.1, 0.9, 0], 2)[0].doc.id).toBe("y");
  });

  it("returns nothing for unrelated queries without embeddings", () => {
    expect(hybridRank(docs, "kubernetes", null, 3)).toEqual([]);
  });

  it("respects the limit", () => {
    expect(hybridRank(docs, "bot memory coffee samuel", null, 2)).toHaveLength(2);
  });
});
