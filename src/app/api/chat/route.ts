import { createAgentUIStreamResponse, generateId, type UIMessage } from "ai";
import { z } from "zod";
import { createMindAgent, type MessageMetadata, type MindUIMessage } from "@/lib/ai/agent";
import { errorResponse, readJson } from "@/lib/http";
import { buildMemoryContext, isMockMode } from "@/lib/mind/service";
import { effectiveModelId, friendlyModelError } from "@/lib/ai/models";
import { getStore } from "@/lib/mind/store";
import { parseFeelingTag } from "@/lib/mood";
import { conversationIdSchema } from "@/lib/mind/types";

export const maxDuration = 120;

const bodySchema = z.object({
  id: conversationIdSchema,
  messages: z.array(z.custom<UIMessage>((m) => typeof m === "object" && m !== null)).min(1).max(500),
});

function textOf(message: UIMessage | undefined) {
  return (message?.parts ?? [])
    .map((p) => (p.type === "text" ? p.text : ""))
    .join(" ")
    .trim();
}

function titleFrom(text: string) {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return "New chat";
  return clean.length > 60 ? `${clean.slice(0, 57).trimEnd()}…` : clean;
}

export async function POST(req: Request) {
  try {
    const { id, messages } = bodySchema.parse(await readJson(req));
    const store = await getStore();
    const [settings, mood] = await Promise.all([
      store.getSettings(),
      store.listMoods(1).then((m) => m[0] ?? null).catch(() => null),
    ]);
    const demo = isMockMode();

    const lastUser = [...messages].reverse().find((m) => m.role === "user");
    const query = textOf(lastUser);
    // Memory is best-effort: a storage hiccup shouldn't block the reply.
    const memory = await buildMemoryContext(query).catch((err) => {
      console.error("[mindmahp] recall failed", err);
      return { hits: [], links: [], text: "" };
    });

    const agent = createMindAgent({ settings, memoryContext: memory.text, demo, mood });
    const firstUser = messages.find((m) => m.role === "user");

    return createAgentUIStreamResponse({
      agent,
      uiMessages: messages,
      abortSignal: req.signal,
      generateMessageId: generateId,
      messageMetadata: ({ part }): MessageMetadata | undefined => {
        if (part.type === "start") {
          return {
            recalled: memory.hits.map((h) => h.id),
            recalledLinks: memory.links.map((l) => l.id),
            model: demo ? "demo" : effectiveModelId(settings.model),
            demo,
            createdAt: Date.now(),
            mood,
          };
        }
        return undefined;
      },
      onEnd: async ({ messages: finalMessages }) => {
        // How he feels after this reply, from the hidden tag at its end.
        const reply = textOf(finalMessages.findLast((m) => m.role === "assistant"));
        const feeling = parseFeelingTag(reply);
        if (feeling) await store.addMood(feeling, "chat").catch((err) => console.error("[mindmahp] mood save failed", err));
        try {
          await store.saveConversation(id, titleFrom(textOf(firstUser)), finalMessages as MindUIMessage[]);
        } catch (err) {
          console.error("[mindmahp] failed to save conversation", err);
        }
      },
      // Tool errors are already safe, human-readable messages: keep them.
      redactToolErrors: false,
      onError: (err) => {
        console.error("[mindmahp] chat stream error", err);
        return friendlyModelError(err);
      },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
