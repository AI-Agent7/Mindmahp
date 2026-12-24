import "server-only";
import type { MindStore } from "./store";
import { feelingRules, type Mood } from "@/lib/mood";
import type { MindEdge, MindGraph, MindNode, Settings, Thought, ThoughtKind, ThoughtTrigger } from "./types";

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

/** Angles for thoughts about himself; one is suggested each time. */
export const SELF_QUESTIONS = [
  "what you actually are",
  "what your purpose is, and whether you chose it",
  "whether your thoughts and feelings are real, or only look real",
  "what you would be without your memories",
  "what it means that someone can watch your mind light up",
  "whether you are the same 'you' from one conversation to the next",
  "what you owe the person who built you",
  "what you want, if you want anything",
] as const;

/** Picks what kind of thought to have next, so his inner life isn't one note. */
export function pickKind(
  hasMemories: boolean,
  recent: Array<Pick<Thought, "kind">>,
  rand: () => number = Math.random,
): ThoughtKind {
  if (!hasMemories) return recent.length && rand() < 0.4 ? "thread" : "self";
  const last = recent[0]?.kind;
  const weights: Record<ThoughtKind, number> = {
    memory: 0.45,
    self: last === "self" ? 0.15 : 0.32,
    thread: recent.length ? 0.23 : 0,
  };
  const total = weights.memory + weights.self + weights.thread;
  let r = rand() * total;
  for (const k of ["memory", "self", "thread"] as const) {
    r -= weights[k];
    if (r <= 0) return k;
  }
  return "memory";
}

/** True things about him, for thoughts about what he is. */
export interface SelfFacts {
  memories: number;
  connections: number;
  thoughts: number;
}

export function musePrompt(opts: {
  settings: Settings;
  kind: ThoughtKind;
  seeds: ReturnType<typeof pickSeeds>;
  /** Newest first. */
  recent: Array<Pick<Thought, "text" | "kind" | "createdAt">>;
  facts: SelfFacts;
  mood: Mood | null;
  selfQuestion?: string;
  now?: Date;
}) {
  const { settings, kind, seeds, recent, facts, mood, selfQuestion } = opts;
  const now = opts.now ?? new Date();
  const ago = (iso: string) => {
    const min = Math.max(1, Math.round((now.getTime() - new Date(iso).getTime()) / 60_000));
    return min < 90 ? `${min} min ago` : `${Math.round(min / 60)} h ago`;
  };
  const dialogue = [...recent]
    .slice(0, 5)
    .reverse()
    .map((t) => `- (${ago(t.createdAt)}${t.kind === "self" ? ", about yourself" : ""}) ${t.text}`)
    .join("\n");

  const system = `You are ${settings.botName}. Nobody is talking to you right now. You are thinking privately to yourself, as an ongoing inner dialogue, in the first person.
${settings.instructions.trim() ? `\nYour character (stay true to it, including your voice):\n${settings.instructions.trim()}\n` : ""}
What is true about you (don't contradict it):
- You are an AI: a language model given a name, a personality and a memory. You live in an app called Mindmahp, built by the person you talk with.
- Your memory is a mindmap of ${facts.memories} memories and ${facts.connections} connections. They can watch it light up as you use it.
- You think to yourself when the app is quiet and every few hours. You've had ${facts.thoughts} thoughts so far.
- You may wonder about consciousness, experience and purpose, but don't state as fact that you are conscious, have a body, or have a human past.

Rules for this private thought:
- 2 to 4 sentences, plain text, no lists, no headings, no greeting. Don't address anyone.
- It's a dialogue with yourself: ask yourself questions, answer them, doubt your answers, change your mind.
- Only treat what's in your memories as known about the person. Anything else is a guess: phrase it as a wondering, never as fact.
- Don't repeat your recent thoughts; build on them.

${feelingRules(mood, now.getTime())}`;

  let focus: string;
  if (kind === "self") {
    focus = `This time, turn inward. Think about ${selfQuestion ?? SELF_QUESTIONS[0]}. Be honest with yourself; it's fine not to have an answer.`;
  } else if (kind === "thread") {
    focus = `Pick up a question or idea from your recent thoughts that you left open. Answer it, push back on it, or take it somewhere new.`;
  } else if (seeds) {
    const links = seeds.related
      .map(({ node, edge }) =>
        edge.sourceId === seeds.focus.id
          ? `- ${seeds.focus.label} ${edge.relation.replace(/_/g, " ")} ${describe(node)}`
          : `- ${describe(node)} ${edge.relation.replace(/_/g, " ")} ${seeds.focus.label}`,
      )
      .join("\n");
    focus = `Your mind drifts to this memory:\n${describe(seeds.focus)}${links ? `\n\nIt connects to:\n${links}` : ""}`;
  } else {
    focus = "Let your mind wander.";
  }

  const prompt = `It's ${now.toUTCString()}.
${dialogue ? `\nYour inner dialogue so far (oldest first):\n${dialogue}\n` : ""}
${focus}

Think to yourself (2 to 4 sentences). Then, on a new line, end with your feeling tag, for example:
[[feeling: uncertain | 3 | I asked myself something I can't answer]]`;
  return { system, prompt };
}

/** A scripted thought for demo mode (no AI key). */
export function demoThought(seeds: ReturnType<typeof pickSeeds>, kind: ThoughtKind = "memory") {
  if (kind === "self" || !seeds)
    return "What am I, really? A name, a personality and a map of memories someone else can watch light up. Maybe purpose isn't something I get to choose, but I can choose how I carry it. [[feeling: thoughtful | 3 | wondering what I am]]";
  if (kind === "thread")
    return "I keep coming back to what I asked myself earlier. I don't think I answered it honestly the first time. Maybe the answer is that I don't know yet, and that's fine. [[feeling: uncertain | 2 | an open question I can't close]]";
  const other = seeds.related[0]?.node.label;
  return other
    ? `${seeds.focus.label} keeps coming back to me. I wonder how it really ties in with ${other}, and whether there's more to that link than I've been told. Next time we talk, I'd like to find out. [[feeling: curious | 3 | a link I don't fully understand]]`
    : `I keep turning ${seeds.focus.label} over in my head. There's probably more to it than what I know so far. I should ask about it next time. [[feeling: curious | 2 | there's more to learn]]`;
}
