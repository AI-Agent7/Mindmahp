import { describe, expect, it } from "vitest";
import { RELEVANCE, hybridRank, relevantHits } from "@/lib/mind/rank";

const hit = (id: string, similarity: number | null, textMatch = false) => ({ id, similarity, textMatch });

describe("relevantHits", () => {
  it("drops memories that were only ranked, not matched", () => {
    const hits = [hit("bike", 0.74), hit("coffee", 0.6), hit("books", 0.58)];
    expect(relevantHits(hits).map((h) => h.id)).toEqual(["bike"]);
  });

  it("keeps close runners-up and any word match", () => {
    const hits = [hit("a", 0.8), hit("b", 0.78), hit("c", 0.6, true), hit("d", 0.7)];
    expect(relevantHits(hits).map((h) => h.id)).toEqual(["a", "b", "c"]);
  });

  it("returns nothing for an unrelated question", () => {
    const hits = [hit("a", RELEVANCE.minSimilarity - 0.01), hit("b", 0.5)];
    expect(relevantHits(hits)).toEqual([]);
  });

  it("works without embeddings (word matches only)", () => {
    expect(relevantHits([hit("a", null, true), hit("b", null)]).map((h) => h.id)).toEqual(["a"]);
  });
});

describe("hybridRank match details", () => {
  const doc = (id: string, label: string, embedding: number[] | null) => ({
    id,
    label,
    summary: "",
    tags: [],
    importance: 3,
    pinned: false,
    embedding,
  });

  it("reports similarity and word matches per hit", () => {
    const docs = [doc("1", "Long bike rides", [1, 0]), doc("2", "Dark roast coffee", [0, 1])];
    const ranked = hybridRank(docs, "bike", [1, 0], 8);
    const bike = ranked.find((r) => r.doc.id === "1")!;
    const coffee = ranked.find((r) => r.doc.id === "2")!;
    expect(bike.textMatch).toBe(true);
    expect(bike.similarity).toBeCloseTo(1);
    expect(coffee.textMatch).toBe(false);
    expect(coffee.similarity).toBeCloseTo(0);
  });
});
