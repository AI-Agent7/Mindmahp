import "server-only";
import { generateText, streamText } from "ai";
import { resolveChatModel } from "@/lib/ai/models";
import { isMockMode } from "./service";
import type { MindStore } from "./store";
import { demoThought, musePrompt, pickSeeds } from "./thinking";
import type { ThoughtTrigger } from "./types";

/** Everything needed to have one thought, or null when there's nothing to think about. */
export async function prepareThought(store: MindStore) {
  const [graph, settings, recent] = await Promise.all([store.getGraph(), store.getSettings(), store.listThoughts(6)]);
  const seeds = pickSeeds(graph, new Set(recent.flatMap((t) => t.nodeIds)));
  if (!seeds) return null;
  const nodeIds = [seeds.focus.id, ...seeds.related.map((r) => r.node.id)];
  // The stored links his mind follows from the focus memory.
  const linkIds = seeds.related.map((r) => r.edge.id);
  const { system, prompt } = musePrompt(settings, seeds, recent.slice(0, 4).map((t) => t.text));
  return { settings, seeds, nodeIds, linkIds, system, prompt };
}

type Prepared = NonNullable<Awaited<ReturnType<typeof prepareThought>>>;

const clean = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, 4000);

/** Streams one thought as plain text and saves it when it's done. */
export function streamThought(store: MindStore, p: Prepared, trigger: ThoughtTrigger): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  if (isMockMode()) {
    const words = demoThought(p.seeds).split(/(?<= )/);
    return new ReadableStream({
      async start(controller) {
        for (const w of words) {
          controller.enqueue(encoder.encode(w));
          await new Promise((r) => setTimeout(r, 45));
        }
        await store.addThought({ text: clean(words.join("")), nodeIds: p.nodeIds, trigger });
        controller.close();
      },
    });
  }
  const result = streamText({
    model: resolveChatModel(p.settings.model).model,
    system: p.system,
    prompt: p.prompt,
    maxOutputTokens: 400,
    temperature: 1,
  });
  return new ReadableStream({
    async start(controller) {
      let text = "";
      try {
        for await (const delta of result.textStream) {
          text += delta;
          controller.enqueue(encoder.encode(delta));
        }
        if (clean(text)) await store.addThought({ text: clean(text), nodeIds: p.nodeIds, trigger });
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
  const text = isMockMode()
    ? demoThought(p.seeds)
    : (
        await generateText({
          model: resolveChatModel(p.settings.model).model,
          system: p.system,
          prompt: p.prompt,
          maxOutputTokens: 400,
          temperature: 1,
        })
      ).text;
  if (!clean(text)) return null;
  return store.addThought({ text: clean(text), nodeIds: p.nodeIds, trigger });
}
