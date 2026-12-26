import type { MindGraph, MindTrace } from "./types";
import type { MindStore } from "./store";

const MAX_THOUGHTS = 3000;
const MAX_CONVERSATIONS = 60;

/**
 * Every thought and reply that drew on a memory, tied to that one memory.
 * Thoughts record the memories they were about (the first is the one they
 * started from); replies record the memories recall brought in (best match
 * first). Anything without a recorded memory is left out: no guessing.
 */
export async function listTraces(store: MindStore, graph: MindGraph): Promise<MindTrace[]> {
  const ids = new Set(graph.nodes.map((n) => n.id));
  if (ids.size === 0) return [];
  const [thoughts, convs] = await Promise.all([
    store.listThoughts(MAX_THOUGHTS).catch(() => []),
    store.recentConversationMessages(MAX_CONVERSATIONS).catch(() => []),
  ]);
  const traces: MindTrace[] = [];
  for (const t of thoughts) {
    const nodeId = t.nodeIds.find((id) => ids.has(id));
    if (nodeId) traces.push({ id: `t:${t.id}`, nodeId, kind: "thought", at: t.createdAt });
  }
  for (const c of convs) {
    for (const m of c.messages as { id?: string; role?: string; metadata?: { recalled?: unknown; createdAt?: unknown } }[]) {
      if (!m || m.role !== "assistant" || !Array.isArray(m.metadata?.recalled)) continue;
      const nodeId = (m.metadata.recalled as unknown[]).find((id): id is string => typeof id === "string" && ids.has(id));
      if (!nodeId) continue;
      const at = typeof m.metadata.createdAt === "number" ? new Date(m.metadata.createdAt).toISOString() : "";
      traces.push({ id: `r:${c.id}:${m.id ?? traces.length}`, nodeId, kind: "reply", at });
    }
  }
  return traces;
}
