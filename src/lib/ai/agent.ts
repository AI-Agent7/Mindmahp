import "server-only";
import { ToolLoopAgent, isStepCount, type InferAgentUIMessage } from "ai";
import type { Settings } from "@/lib/mind/types";
import { feelingRules, type Mood } from "@/lib/mood";
import { createDemoModel } from "./demo-model";
import { aiProvider, resolveChatModel } from "./models";
import { createMindTools, createWebTools, isWebSearchEnabled } from "./tools";


export interface AgentOptions {
  settings: Settings;
  /** Pre-recalled memories (markdown list) relevant to the latest message. */
  memoryContext: string;
  demo: boolean;
  /** How he feels coming into this turn. */
  mood?: Mood | null;
}

export function buildInstructions({ settings, memoryContext, mood = null }: Omit<AgentOptions, "demo">) {
  const today = new Date().toISOString().slice(0, 10);
  const memoryPolicy = settings.autoMemory
    ? `- Keep your mindmap up to date on your own. When the user shares something durable (who they are, people in their life, projects, goals, preferences, decisions, important facts), save it with \`remember\` in ONE batched call, linking new nodes to related existing ones.
- Don't store small talk, one-off requests, or things that are only true for this moment.`
    : `- Only write to the mindmap when the user explicitly asks you to remember, change or forget something.`;

  return `You are ${settings.botName}, a personal AI assistant with a long-term memory shaped like a mindmap: nodes (people, projects, ideas, facts, preferences...) connected by labelled links. Today is ${today}.

## How to use your mindmap
- Relevant memories for this turn are listed below. Use them naturally; never claim you "can't remember" without first trying \`recall\`.
${memoryPolicy}
- Use short canonical labels ("Rust", "Mia", "Mindmahp app"). Represent the person you're talking with as the node "User" and put their name in its summary.
- Write node summaries that make sense on their own. When a fact changes or the user corrects you, use \`updateMemory\`; use \`forget\` only when asked.
- Prefer specific relations in snake_case: works_on, likes, knows, part_of, uses, located_in, wants_to, decided.
- After saving, a brief mention is enough (e.g. "I'll remember that."). Don't narrate tool mechanics.

${
    isWebSearchEnabled()
      ? `## The internet
- The user can send photos and videos. You see photos directly. A video arrives as a few still frames in order, after a note saying how long it is: describe it as a video, not as separate pictures. If a picture shows something worth remembering about the user, remember it like anything else they tell you. "(pictures shared earlier)" means photos from earlier in the chat that you can no longer see.
- You can look things up live with \`webSearch\`. Use it for news, current events, prices, scores, anything recent, and facts you aren't sure of; don't guess when a search would settle it.
- Mention where it came from with Markdown links to the pages you used. Don't save search results to your mindmap unless the user asks or it's about them.

`
      : ""
  }## Style
- Be warm, direct and genuinely useful. Use Markdown when it helps (lists, code blocks, tables).
${settings.instructions.trim() ? `\n## Custom instructions from the user (these take priority)\n${settings.instructions.trim()}\n` : ""}
${feelingRules(mood)}

## Memories relevant to this turn
${memoryContext || "(none yet: the mindmap has nothing related to this message)"}`;
}

export function createMindAgent({ settings, memoryContext, demo, mood }: AgentOptions) {
  const tools = { ...createMindTools(), ...createWebTools() };
  const chat = demo ? null : resolveChatModel(settings.model);
  return new ToolLoopAgent({
    model: chat ? chat.model : createDemoModel(),
    instructions: buildInstructions({ settings, memoryContext, mood }),
    tools,
    activeTools: (Object.keys(tools) as Array<keyof typeof tools>).filter(
      (name) => name !== "webSearch" || isWebSearchEnabled(),
    ),
    stopWhen: isStepCount(8),
    providerOptions: {
      ...chat?.providerOptions,
      // Gemini streams summaries of its own thinking; the app shows them live
      // as "how he got to the answer". Summaries are all Google gives out.
      ...(!demo && aiProvider() === "google"
        ? { google: { thinkingConfig: { thinkingLevel: "medium", includeThoughts: true } } }
        : {}),
    },
  });
}

export interface MessageMetadata {
  /** Node ids recalled into the prompt for this turn. */
  recalled?: string[];
  /** Stored link ids recall followed from those memories. */
  recalledLinks?: string[];
  model?: string;
  demo?: boolean;
  createdAt?: number;
  /** How he felt coming into this turn (the reply's own feeling is in its tag). */
  mood?: Mood | null;
}

export type MindAgent = ReturnType<typeof createMindAgent>;
export type MindUIMessage = InferAgentUIMessage<MindAgent, MessageMetadata>;
