import "server-only";
import { ToolLoopAgent, isStepCount, type InferAgentUIMessage } from "ai";
import type { Settings } from "@/lib/mind/types";
import { createDemoModel } from "./demo-model";
import { aiProvider, resolveChatModel } from "./models";
import { createMindTools, createWebTools, isWebSearchEnabled } from "./tools";


export interface AgentOptions {
  settings: Settings;
  /** Pre-recalled memories (markdown list) relevant to the latest message. */
  memoryContext: string;
  demo: boolean;
}

export function buildInstructions({ settings, memoryContext }: Omit<AgentOptions, "demo">) {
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

## Style
- Be warm, direct and genuinely useful. Use Markdown when it helps (lists, code blocks, tables).
${settings.instructions.trim() ? `\n## Custom instructions from the user (these take priority)\n${settings.instructions.trim()}\n` : ""}
## Memories relevant to this turn
${memoryContext || "(none yet: the mindmap has nothing related to this message)"}`;
}

export function createMindAgent({ settings, memoryContext, demo }: AgentOptions) {
  const tools = { ...createMindTools(), ...createWebTools() };
  const chat = demo ? null : resolveChatModel(settings.model);
  return new ToolLoopAgent({
    model: chat ? chat.model : createDemoModel(),
    instructions: buildInstructions({ settings, memoryContext }),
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
}

export type MindAgent = ReturnType<typeof createMindAgent>;
export type MindUIMessage = InferAgentUIMessage<MindAgent, MessageMetadata>;
