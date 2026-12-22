import { createAgentUIStreamResponse, generateId, type UIMessage } from "ai";
import { z } from "zod";
import { createMindAgent, type MessageMetadata, type MindUIMessage } from "@/lib/ai/agent";
import { errorResponse, readJson } from "@/lib/http";
import { buildMemoryContext, isMockMode } from "@/lib/mind/service";
import { getStore } from "@/lib/mind/store";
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
    const settings = await store.getSettings();
    const demo = isMockMode();

    const lastUser = [...messages].reverse().find((m) => m.role === "user");
    const query = textOf(lastUser);
    // Memory is best-effort: a storage hiccup shouldn't block the reply.
    const memory = await buildMemoryContext(query).catch((err) => {
      console.error("[mindmahp] recall failed", err);
      return { hits: [], text: "" };
    });

    const agent = createMindAgent({ settings, memoryContext: memory.text, demo });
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
            model: demo ? "demo" : settings.model,
            demo,
            createdAt: Date.now(),
          };
        }
        return undefined;
      },
      onEnd: async ({ messages: finalMessages }) => {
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
        const message = err instanceof Error ? err.message : String(err);
        if (/api key|unauthori[sz]ed|authentication|oidc/i.test(message)) {
          return "The AI Gateway rejected the request. Check AI_GATEWAY_API_KEY (or link the project on Vercel).";
        }
        if (/credit|billing|payment|quota/i.test(message)) {
          return "The AI Gateway account needs credits or a payment method.";
        }
        return "The model ran into a problem. Please try again.";
      },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
