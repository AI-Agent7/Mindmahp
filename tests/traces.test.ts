import { describe, expect, it } from "vitest";
import { listTraces } from "@/lib/mind/traces";
import type { MindStore } from "@/lib/mind/store";
import type { MindGraph } from "@/lib/mind/types";

const graph = { nodes: [{ id: "a" }, { id: "b" }], edges: [] } as unknown as MindGraph;

function store(thoughts: unknown[], convs: unknown[]): MindStore {
  return {
    listThoughts: async () => thoughts,
    recentConversationMessages: async () => convs,
  } as unknown as MindStore;
}

describe("listTraces", () => {
  it("ties each thought and reply to exactly one recorded memory, and guesses nothing", async () => {
    const traces = await listTraces(
      store(
        [
          { id: "t1", nodeIds: ["gone", "b", "a"], createdAt: "x" },
          { id: "t2", nodeIds: [], createdAt: "x" },
        ],
        [
          {
            id: "c1",
            messages: [
              { id: "m1", role: "user", metadata: { recalled: ["a"] } },
              { id: "m2", role: "assistant", metadata: { recalled: ["a", "b"], createdAt: 0 } },
              { id: "m3", role: "assistant", metadata: {} },
            ],
          },
        ],
      ),
      graph,
    );
    expect(traces.map((t) => [t.kind, t.nodeId])).toEqual([
      ["thought", "b"],
      ["reply", "a"],
    ]);
  });
});
