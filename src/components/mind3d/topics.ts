import type { MindEdge, MindNode } from "@/lib/mind/types";

/**
 * Groups memories into topics from the real connections between them, so the
 * thought map can give each topic its own colour and region. Memories that
 * link to each other share a topic (weighted label propagation); memories
 * with no connections yet are grouped by their kind. Topic 0 is the largest.
 * Deterministic: the same graph always gives the same topics.
 */
export function findTopics(nodes: readonly MindNode[], edges: readonly MindEdge[]) {
  const ordered = [...nodes].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  const adj = new Map<string, { id: string; w: number }[]>();
  for (const n of ordered) adj.set(n.id, []);
  for (const e of edges) {
    if (!adj.has(e.sourceId) || !adj.has(e.targetId) || e.sourceId === e.targetId) continue;
    const w = Math.max(0.1, e.weight || 1);
    adj.get(e.sourceId)!.push({ id: e.targetId, w });
    adj.get(e.targetId)!.push({ id: e.sourceId, w });
  }
  const label = new Map<string, string>();
  for (const n of ordered) label.set(n.id, n.id);
  for (let round = 0; round < 15; round++) {
    let changed = false;
    for (const n of ordered) {
      const near = adj.get(n.id)!;
      if (!near.length) continue;
      const score = new Map<string, number>();
      // A little weight on its own label keeps topics from flickering.
      score.set(label.get(n.id)!, 0.5);
      for (const { id, w } of near) {
        const l = label.get(id)!;
        score.set(l, (score.get(l) ?? 0) + w);
      }
      let best = label.get(n.id)!;
      let bestScore = -1;
      for (const [l, s] of score) {
        if (s > bestScore + 1e-9 || (Math.abs(s - bestScore) <= 1e-9 && l < best)) {
          best = l;
          bestScore = s;
        }
      }
      if (best !== label.get(n.id)) {
        label.set(n.id, best);
        changed = true;
      }
    }
    if (!changed) break;
  }
  for (const n of ordered) if (!adj.get(n.id)!.length) label.set(n.id, `kind:${n.kind}`);

  const groups = new Map<string, string[]>();
  for (const n of ordered) {
    const l = label.get(n.id)!;
    if (!groups.has(l)) groups.set(l, []);
    groups.get(l)!.push(n.id);
  }
  // Largest first; ties go to the topic that started earliest.
  const firstSeen = new Map<string, number>();
  ordered.forEach((n, i) => {
    const l = label.get(n.id)!;
    if (!firstSeen.has(l)) firstSeen.set(l, i);
  });
  const sorted = [...groups.keys()].sort(
    (a, b) => groups.get(b)!.length - groups.get(a)!.length || firstSeen.get(a)! - firstSeen.get(b)!,
  );
  const topic = new Map<string, number>();
  sorted.forEach((l, i) => {
    for (const id of groups.get(l)!) topic.set(id, i);
  });
  return { topic, count: sorted.length, sizes: sorted.map((l) => groups.get(l)!.length) };
}

export type Topics = ReturnType<typeof findTopics>;

/**
 * Topic colours for the thought map, after the coloured data-sculpture
 * Samuel chose: saturated but not neon, distinct side by side.
 */
export const TOPIC_COLORS = [
  "#e8a23a", // amber
  "#3fd0c0", // teal
  "#d9478f", // magenta
  "#9ccf45", // lime
  "#e0622f", // orange
  "#7b6cf0", // violet
  "#efd35a", // yellow
  "#3a9bea", // blue
  "#b0463c", // brick
  "#69e0a0", // mint
  "#c07be6", // lilac
  "#a1773f", // bronze
] as const;

export const topicColor = (i: number) => TOPIC_COLORS[((i % TOPIC_COLORS.length) + TOPIC_COLORS.length) % TOPIC_COLORS.length];
