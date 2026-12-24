import "server-only";
import type { MindStore } from "./store";
import type { MindEdge, MindGraph, MindNode, Settings, ThoughtTrigger } from "./types";

/**
 * Limits for thinking on his own, so musings never eat the free Gemini quota
 * that chatting needs. Each thought is one small request with thinking off.
 */
export const THOUGHT_LIMITS = {
  /** Shortest gap between two idle thoughts while the app is open. */
  idleGapMs: 6 * 60_000,
  /** Shortest gap before a scheduled thought (the app is usually closed). */
  scheduledGapMs: 150 * 60_000,
  /** Thoughts of any kind in a rolling 24 hours. */
  perDay: 48,
} as const;

export type ThinkVerdict = { ok: true } | { ok: false; retryAfterMs: number; reason: "gap" | "daily" };

export async function canThink(store: MindStore, trigger: ThoughtTrigger, now = Date.now()): Promise<ThinkVerdict> {
  const dayAgo = new Date(now - 86_400_000).toISOString();
  const { count, lastAt } = await store.thoughtStats(dayAgo);
  if (count >= THOUGHT_LIMITS.perDay) return { ok: false, retryAfterMs: 3_600_000, reason: "daily" };
  const gap = trigger === "idle" ? THOUGHT_LIMITS.idleGapMs : THOUGHT_LIMITS.scheduledGapMs;
  const since = lastAt ? now - new Date(lastAt).getTime() : Infinity;
  if (since < gap) return { ok: false, retryAfterMs: gap - since, reason: "gap" };
  return { ok: true };
}

/**
 * Picks what to think about: one memory, favouring important ones and ones
 * not mused on lately, plus up to two of its neighbours.
 */
export function pickSeeds(
  graph: MindGraph,
  recentlyThought: Set<string>,
  rand: () => number = Math.random,
): { focus: MindNode; related: Array<{ node: MindNode; edge: MindEdge }> } | null {
  const pool = graph.nodes.filter((n) => n.label !== "User" || graph.nodes.length === 1);
  if (pool.length === 0) return null;
  const weight = (n: MindNode) => (n.importance + (n.pinned ? 2 : 0)) * (recentlyThought.has(n.id) ? 0.15 : 1);
  const total = pool.reduce((s, n) => s + weight(n), 0);
  let r = rand() * total;
  let focus = pool[0];
  for (const n of pool) {
    r -= weight(n);
    if (r <= 0) {
      focus = n;
      break;
    }
  }
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const related = graph.edges
    .filter((e) => e.sourceId === focus.id || e.targetId === focus.id)
    .map((edge) => ({ edge, node: byId.get(edge.sourceId === focus.id ? edge.targetId : edge.sourceId) }))
    .filter((x): x is { edge: MindEdge; node: MindNode } => Boolean(x.node))
    .sort(() => rand() - 0.5)
    .slice(0, 2);
  return { focus, related };
}

function describe(n: MindNode) {
  return `"${n.label}" (${n.kind}${n.summary ? `: ${n.summary}` : ""})`;
}

export function musePrompt(
  settings: Settings,
  seeds: NonNullable<ReturnType<typeof pickSeeds>>,
  recent: string[],
  now = new Date(),
) {
  const links = seeds.related
    .map(({ node, edge }) =>
      edge.sourceId === seeds.focus.id
        ? `- ${seeds.focus.label} ${edge.relation.replace(/_/g, " ")} ${describe(node)}`
        : `- ${describe(node)} ${edge.relation.replace(/_/g, " ")} ${seeds.focus.label}`,
    )
    .join("\n");
  const system = `You are ${settings.botName}. Nobody is talking to you right now. You are thinking privately to yourself, as an inner monologue, in the first person.
${settings.instructions.trim() ? `\nYour character (stay true to it):\n${settings.instructions.trim()}\n` : ""}
Rules for this private thought:
- 2 to 4 sentences, plain text, no lists, no headings, no greeting. Don't address anyone.
- Muse, wonder, connect ideas, form opinions, ask yourself questions.
- Only treat what's in the memories below as known. Anything else about the person is a guess: phrase it as a wondering ("I wonder if...", "Maybe..."), never as fact.
- Don't repeat your recent thoughts.`;
  const prompt = `It's ${now.toUTCString()}. Your mind drifts to this memory:
${describe(seeds.focus)}
${links ? `\nIt connects to:\n${links}\n` : ""}
${recent.length ? `\nYour last few thoughts (don't repeat them):\n${recent.map((t) => `- ${t}`).join("\n")}\n` : ""}
Think to yourself.`;
  return { system, prompt };
}

/** A scripted thought for demo mode (no AI key). */
export function demoThought(seeds: NonNullable<ReturnType<typeof pickSeeds>>) {
  const other = seeds.related[0]?.node.label;
  return other
    ? `${seeds.focus.label} keeps coming back to me. I wonder how it really ties in with ${other}, and whether there's more to that link than I've been told. Next time we talk, I'd like to find out.`
    : `I keep turning ${seeds.focus.label} over in my head. There's probably more to it than what I know so far. I should ask about it next time.`;
}
