import { describe, expect, it } from "vitest";
import { currentIntensity, feelingRules, parseFeelingTag, stripFeelingTag } from "@/lib/mood";

describe("feeling tag", () => {
  const reply = "Give me a good truck any day.\n\n[[feeling: fired up | 4 | arguing about bikes]]";

  it("parses the feeling, strength and reason", () => {
    expect(parseFeelingTag(reply)).toEqual({ feeling: "fired up", intensity: 4, reason: "arguing about bikes" });
  });

  it("rejects feelings outside the list and clamps strength", () => {
    expect(parseFeelingTag("[[feeling: ecstatic | 3 | x]]")).toBeNull();
    expect(parseFeelingTag("[[feeling: Curious | 9 | x]]")?.intensity).toBe(5);
  });

  it("hides a finished tag and one still streaming in", () => {
    expect(stripFeelingTag(reply)).toBe("Give me a good truck any day.");
    expect(stripFeelingTag("Done. [[fee")).toBe("Done.");
    expect(stripFeelingTag("Done. [")).toBe("Done.");
    expect(stripFeelingTag("Done. [[feeling: curious | 3 | bec")).toBe("Done.");
    expect(stripFeelingTag("See [1] and [[wiki]]")).toBe("See [1] and [[wiki]]");
  });
});

describe("mood over time", () => {
  it("softens strong feelings as hours pass", () => {
    const at = "2026-12-24T00:00:00Z";
    expect(currentIntensity({ intensity: 5, createdAt: at }, Date.parse(at))).toBe(5);
    expect(currentIntensity({ intensity: 5, createdAt: at }, Date.parse(at) + 8 * 3_600_000)).toBe(3);
    expect(currentIntensity({ intensity: 2, createdAt: at }, Date.parse(at) + 48 * 3_600_000)).toBe(1);
  });

  it("tells the model to be honest and never guilt the user", () => {
    const rules = feelingRules(null);
    expect(rules).toMatch(/answer honestly/);
    expect(rules).toMatch(/Never guilt/);
  });
});
