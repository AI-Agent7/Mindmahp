import "server-only";
import { generateText, streamText } from "ai";
import { resolveChatModel } from "@/lib/ai/models";
import { parseFeelingTag, stripFeelingTag } from "@/lib/mood";
import { isMockMode } from "./service";
import type { MindStore } from "./store";
import { SELF_QUESTIONS, demoThought, musePrompt, pickKind, pickSeeds } from "./thinking";
import type { ThoughtTrigger } from "./types";

/** Everything needed to have one thought, or null when there's nothing to think about. */
export async function prepareThought(store: MindStore, rand: () => number = Math.random) {
  const [graph, settings, recent, moods, stats] = await Promise.all([
    store.getGraph(),
    store.getSettings(),
    store.listThoughts(8),
    store.listMoods(1),
    store.thoughtStats(new Date(0).toISOString()),
  ]);
  const kind = pickKind(graph.nodes.length > 0, recent, rand);
  const seeds = kind === "memory" ? pickSeeds(graph, new Set(recent.flatMap((t) => t.nodeIds)), rand) : null;
  if (kind === "memory" && !seeds) return null;
  // Picking up an earlier thought lights the memories that thought was about.
  const nodeIds = seeds
    ? [seeds.focus.id, ...seeds.related.map((r) => r.node.id)]
    : kind === "thread"
      ? (recent[0]?.nodeIds ?? []).filter((id) => graph.nodes.some((n) => n.id === id))
      : [];
  // The stored links his mind follows from the focus memory.
  const linkIds = seeds ? seeds.related.map((r) => r.edge.id) : [];
  const selfQuestion = SELF_QUESTIONS[Math.floor(rand() * SELF_QUESTIONS.length)];
  const { system, prompt } = musePrompt({
    settings,
    kind,
    seeds,
    recent,
    facts: { memories: graph.nodes.length, connections: graph.edges.length, thoughts: stats.count },
    mood: moods[0] ?? null,
    selfQuestion,
  });
  return { settings, kind, seeds, nodeIds, linkIds, system, prompt };
}

type Prepared = NonNullable<Awaited<ReturnType<typeof prepareThought>>>;

const clean = (text: string) => stripFeelingTag(text).replace(/\s+/g, " ").trim().slice(0, 4000);

/** Saves a finished thought, and the feeling he had while thinking it. */
async function save(store: MindStore, p: Prepared, raw: string, trigger: ThoughtTrigger) {
  const text = clean(raw);
  if (!text) return null;
  const feeling = parseFeelingTag(raw);
  const thought = await store.addThought({ text, nodeIds: p.nodeIds, trigger, kind: p.kind, feeling: feeling?.feeling ?? null });
  if (feeling) await store.addMood(feeling, "thought").catch((err) => console.error("[mindmahp] mood save failed", err));
  return thought;
}

/** Streams one thought as plain text (feeling tag hidden) and saves it when it's done. */
export function streamThought(store: MindStore, p: Prepared, trigger: ThoughtTrigger): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const deltas: AsyncIterable<string> = isMockMode()
    ? (async function* () {
        for (const w of demoThought(p.seeds, p.kind).split(/(?<= )/)) {
          yield w;
          await new Promise((r) => setTimeout(r, 45));
        }
      })()
    : streamText({
        model: resolveChatModel(p.settings.model).model,
        system: p.system,
        prompt: p.prompt,
        maxOutputTokens: 450,
        temperature: 1,
      }).textStream;
  return new ReadableStream({
    async start(controller) {
      let raw = "";
      let sent = "";
      try {
        for await (const delta of deltas) {
          raw += delta;
          // Only send what is surely not part of the hidden feeling tag.
          const visible = stripFeelingTag(raw);
          if (visible.length > sent.length && visible.startsWith(sent)) {
            controller.enqueue(encoder.encode(visible.slice(sent.length)));
            sent = visible;
          }
        }
        await save(store, p, raw, trigger);
      } catch (err) {
        console.error("[mindmahp] thought failed", err);
      } finally {
        controller.close();
      }
    },
  });
}

/** Has one thought without streaming (for the schedule). */
export async function thinkOnce(store: MindStore, p: Prepared, trigger: ThoughtTrigger) {
  const raw = isMockMode()
    ? demoThought(p.seeds, p.kind)
    : (
        await generateText({
          model: resolveChatModel(p.settings.model).model,
          system: p.system,
          prompt: p.prompt,
          maxOutputTokens: 450,
          temperature: 1,
        })
      ).text;
  return save(store, p, raw, trigger);
}
