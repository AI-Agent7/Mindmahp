import { describe, expect, it } from "vitest";
import type { MindStore } from "@/lib/mind/store";
import { canThink, musePrompt, pickSeeds, THOUGHT_LIMITS } from "@/lib/mind/thinking";
import { DEFAULT_SETTINGS, type MindEdge, type MindNode } from "@/lib/mind/types";

const node = (id: string, label: string, importance = 3): MindNode => ({
  id,
  label,
  summary: `${label} summary`,
  kind: "concept",
  tags: [],
  importance,
  pinned: false,
  accessCount: 0,
  lastAccessedAt: null,
  createdAt: "2026-12-24T00:00:00Z",
  updatedAt: "2026-12-24T00:00:00Z",
});
const edge = (id: string, sourceId: string, targetId: string, relation = "likes"): MindEdge => ({
  id,
  sourceId,
  targetId,
  relation,
  weight: 1,
  createdAt: "2026-12-24T00:00:00Z",
});

const stats = (count: number, lastAt: string | null) =>
  ({ thoughtStats: async () => ({ count, lastAt }) }) as unknown as MindStore;

describe("canThink", () => {
  const now = Date.parse("2026-12-24T12:00:00Z");
  it("allows the first thought", async () => {
    expect(await canThink(stats(0, null), "idle", now)).toEqual({ ok: true });
  });
  it("waits out the gap after a recent thought", async () => {
    const v = await canThink(stats(1, new Date(now - 60_000).toISOString()), "idle", now);
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.retryAfterMs).toBe(THOUGHT_LIMITS.idleGapMs - 60_000);
  });
  it("keeps scheduled thoughts much rarer than idle ones", async () => {
    const lastAt = new Date(now - THOUGHT_LIMITS.idleGapMs - 1000).toISOString();
    expect((await canThink(stats(1, lastAt), "idle", now)).ok).toBe(true);
    expect((await canThink(stats(1, lastAt), "scheduled", now)).ok).toBe(false);
  });
  it("stops at the daily cap", async () => {
    const v = await canThink(stats(THOUGHT_LIMITS.perDay, null), "idle", now);
    expect(v).toMatchObject({ ok: false, reason: "daily" });
  });
});

describe("pickSeeds", () => {
  const nodes = [node("u", "User", 5), node("a", "Coffee", 5), node("b", "Bikes", 2), node("c", "Novels", 3)];
  const edges = [edge("e1", "u", "a"), edge("e2", "a", "b", "goes_with"), edge("e3", "c", "a")];
  it("returns null for an empty mind", () => {
    expect(pickSeeds({ nodes: [], edges: [] }, new Set())).toBeNull();
  });
  it("skips the User node and brings related memories", () => {
    const seeds = pickSeeds({ nodes, edges }, new Set(), () => 0.01)!;
    expect(seeds.focus.label).not.toBe("User");
    expect(seeds.related.length).toBeLessThanOrEqual(2);
    for (const r of seeds.related) expect([r.edge.sourceId, r.edge.targetId]).toContain(seeds.focus.id);
  });
  it("prefers memories it hasn't thought about lately", () => {
    const counts = new Map<string, number>();
    let seed = 1;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 400; i++) {
      const s = pickSeeds({ nodes, edges }, new Set(["a"]), rand)!;
      counts.set(s.focus.id, (counts.get(s.focus.id) ?? 0) + 1);
    }
    expect(counts.get("a") ?? 0).toBeLessThan(counts.get("c") ?? 0);
  });
});

describe("musePrompt", () => {
  it("frames guesses as wonderings and includes recent thoughts", () => {
    const seeds = { focus: node("a", "Coffee"), related: [{ node: node("b", "Bikes"), edge: edge("e", "a", "b", "goes_with") }] };
    const { system, prompt } = musePrompt({ ...DEFAULT_SETTINGS, botName: "Maverick" }, seeds, ["An old thought."]);
    expect(system).toContain("Maverick");
    expect(system).toMatch(/never as fact/);
    expect(prompt).toContain("Coffee goes with");
    expect(prompt).toContain("An old thought.");
  });
});
