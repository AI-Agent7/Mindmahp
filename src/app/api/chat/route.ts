import { consumeStream, createAgentUIStreamResponse, generateId, type UIMessage } from "ai";
import { after } from "next/server";
import { z } from "zod";
import { createMindAgent, type MessageMetadata, type MindUIMessage } from "@/lib/ai/agent";
import { errorResponse, readJson } from "@/lib/http";
import { buildMemoryContext, isMockMode } from "@/lib/mind/service";
import { effectiveModelId, friendlyModelError } from "@/lib/ai/models";
import { getStore } from "@/lib/mind/store";
import { parseFeelingTag } from "@/lib/mood";
import { conversationIdSchema } from "@/lib/mind/types";
import { STRIPPED_KEY, VIDEO_NOTE_PREFIX, restoreStripped } from "@/lib/chat-media";

export const maxDuration = 120;

const bodySchema = z.object({
  id: conversationIdSchema,
  messages: z.array(z.custom<UIMessage>((m) => typeof m === "object" && m !== null)).min(1).max(500),
});

function textOf(message: UIMessage | undefined) {
  return (message?.parts ?? [])
    .map((p) => (p.type === "text" && !p.text.startsWith(VIDEO_NOTE_PREFIX) && !p.providerMetadata?.[STRIPPED_KEY] ? p.text : ""))
    .join(" ")
    .trim();
}

function titleFrom(text: string, message?: UIMessage) {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) {
    const files = message?.parts.filter((p) => p.type === "file") ?? [];
    if (files.some((p) => p.type === "file" && p.filename?.startsWith("video-frame"))) return "Video";
    return files.length ? "Photo" : "New chat";
  }
  return clean.length > 60 ? `${clean.slice(0, 57).trimEnd()}…` : clean;
}

export async function POST(req: Request) {
  try {
    const { id, messages } = bodySchema.parse(await readJson(req));
    const store = await getStore();
    const [settings, mood, saved] = await Promise.all([
      store.getSettings(),
      store.listMoods(1).then((m) => m[0] ?? null).catch(() => null),
      // Older messages arrive without their pictures (to keep requests
      // small); the saved copy has them, and they're put back on save.
      store.getConversation(id).catch(() => null),
    ]);
    const keep = <M extends UIMessage>(list: M[]) => restoreStripped(list, saved?.messages as UIMessage[] | undefined);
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
    // Save the new message straight away, so it survives even if the phone's
    // page dies before the reply finishes.
    await store
      .saveConversation(id, titleFrom(textOf(firstUser), firstUser), keep(messages) as MindUIMessage[])
      .catch((err) => console.error("[mindmahp] early save failed", err));

    return createAgentUIStreamResponse({
      agent,
      uiMessages: messages,
      // No abort on disconnect: if the page goes away mid-reply, the reply
      // still finishes on the server and is saved (see consumeSseStream).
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
          await store.saveConversation(id, titleFrom(textOf(firstUser), firstUser), keep(finalMessages) as MindUIMessage[]);
        } catch (err) {
          console.error("[mindmahp] failed to save conversation", err);
        }
      },
      // Read the stream to the end even when nobody is listening any more,
      // and keep the function alive until then, so onEnd always saves.
      consumeSseStream: ({ stream }) => {
        const done = consumeStream({ stream });
        try {
          after(done);
        } catch {
          // Outside a request (tests): the read still runs, just unawaited.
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
