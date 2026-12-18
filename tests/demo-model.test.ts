import { describe, expect, it } from "vitest";
import { extractFacts } from "@/lib/ai/demo-model";

describe("extractFacts (demo model)", () => {
  it("extracts the user's name without swallowing the next word", () => {
    const f = extractFacts("Hi! My name is Sam and I'm building a chat bot called Mindmahp.");
    expect(f.nodes[0].summary).toContain("Their name is Sam.");
    expect(f.links).toContainEqual({ from: "User", relation: "works_on", to: "Chat bot called Mindmahp" });
  });

  it("extracts likes and dislikes", () => {
    const f = extractFacts("I love dark roast coffee. I can't stand meetings without an agenda.");
    expect(f.links.map((l) => l.relation)).toEqual(["likes", "dislikes"]);
  });

  it("returns only the user node when nothing is learned", () => {
    expect(extractFacts("What's the weather?").links).toEqual([]);
  });
});
