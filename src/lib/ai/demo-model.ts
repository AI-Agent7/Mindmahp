import "server-only";
import type {
  LanguageModelV4,
  LanguageModelV4CallOptions,
  LanguageModelV4Prompt,
  LanguageModelV4StreamPart,
} from "@ai-sdk/provider";

/**
 * A scripted, offline "model" used when no AI Gateway credentials are set
 * (and in tests). It really calls the mindmap tools, so the whole pipeline
 * (agent loop, storage, live graph updates, UI) can be tried without a key.
 */

const usage = {
  inputTokens: { total: 0, noCache: 0, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 0, text: 0, reasoning: undefined },
};

function lastUserText(prompt: LanguageModelV4Prompt): string {
  for (let i = prompt.length - 1; i >= 0; i--) {
    const m = prompt[i];
    if (m.role === "user") {
      return m.content
        .map((p) => (p.type === "text" ? p.text : ""))
        .join(" ")
        .trim();
    }
  }
  return "";
}

const title = (s: string) =>
  s
    .trim()
    .replace(/[.!?,;]+$/, "")
    .replace(/\s+/g, " ")
    .replace(/^./, (c) => c.toUpperCase())
    .slice(0, 60);

interface Extracted {
  nodes: Array<{ label: string; summary: string; kind: string; importance: number; tags?: string[] }>;
  links: Array<{ from: string; relation: string; to: string }>;
}

/** Pulls simple facts out of a sentence. Deliberately small and predictable. */
export function extractFacts(text: string): Extracted {
  const out: Extracted = {
    nodes: [{ label: "User", summary: "The person I'm talking with.", kind: "person", importance: 5 }],
    links: [],
  };
  const rules: Array<[RegExp, string, string, number]> = [
    [/\b[Mm]y name is ([A-Za-z][\w'-]*(?: [A-Z][\w'-]+)?)/, "is_named", "person", 5],
    [/\bi(?:'m| am) (?:building|working on|making) (?:an? |the |my )?([^.,!?]+)/i, "works_on", "project", 4],
    [/\bi (?:love|like|enjoy|prefer) ([^.!?]+)/i, "likes", "preference", 3],
    [/\bi (?:hate|dislike|can't stand) ([^.!?]+)/i, "dislikes", "preference", 3],
    [/\bi live in ([^.,!?]+)/i, "lives_in", "place", 4],
    [/\bi work (?:at|for) ([^.,!?]+)/i, "works_at", "concept", 4],
    [/\bmy (?:goal|plan) is to ([^.,!?]+)/i, "wants_to", "idea", 4],
    [/\bi (?:play|do|practi[cs]e) ([^.!?]+)/i, "does", "concept", 3],
    [/\bi (?:have|own|drive) (?:an? |two |three |my )?([^.!?]+)/i, "has", "concept", 3],
    [/\bmy favou?rite [a-z]+ (?:is|are) ([^.!?]+)/i, "favourite", "preference", 3],
    [/\bi believe (?:in )?([^.,!?]+)/i, "believes", "idea", 4],
  ];
  // Lists become separate memories: "I love jazz, steak and fishing".
  const listy = new Set(["likes", "dislikes", "does", "has", "favourite"]);
  const seen = new Set<string>();
  for (const [re, relation, kind, importance] of rules) {
    for (const m of text.matchAll(new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g"))) {
      const items =
        relation !== "is_named" && listy.has(relation) ? m[1].split(/\s*,\s*(?:and\s+)?|\s+and\s+|\s+or\s+/i).filter((x) => x.trim().length > 1) : [m[1]];
      for (const item of items) {
        const label = title(item);
        if (relation !== "is_named" && seen.has(label.toLowerCase())) continue;
        seen.add(label.toLowerCase());
        addFact(label, m[0], relation, kind, importance);
      }
    }
  }
  return out;

  function addFact(label: string, said: string, relation: string, kind: string, importance: number) {
    if (relation === "is_named") {
      out.nodes[0] = {
        label: "User",
        summary: `The person I'm talking with. Their name is ${label}.`,
        kind: "person",
        importance: 5,
        tags: ["user"],
      };
      return;
    }
    out.nodes.push({ label, summary: `Mentioned by the user: "${said.trim()}".`, kind, importance });
    out.links.push({ from: "User", relation, to: label });
  }
}

function textParts(text: string): LanguageModelV4StreamPart[] {
  const id = "t1";
  const words = text.split(/(?<=\s)/);
  return [
    { type: "text-start", id },
    ...words.map((w): LanguageModelV4StreamPart => ({ type: "text-delta", id, delta: w })),
    { type: "text-end", id },
  ];
}

function toStream(parts: LanguageModelV4StreamPart[], delayMs: number) {
  let i = 0;
  return new ReadableStream<LanguageModelV4StreamPart>({
    async pull(controller) {
      if (i >= parts.length) return controller.close();
      if (delayMs && parts[i].type === "text-delta") {
        await new Promise((r) => setTimeout(r, delayMs));
      }
      controller.enqueue(parts[i++]);
    },
  });
}

function respond(options: LanguageModelV4CallOptions): LanguageModelV4StreamPart[] {
  const { prompt } = options;
  const toolNames = new Set((options.tools ?? []).map((t) => t.name));
  const last = prompt[prompt.length - 1];
  const userText = lastUserText(prompt);
  const finish = (reason: "stop" | "tool-calls"): LanguageModelV4StreamPart => ({
    type: "finish",
    usage,
    finishReason: { unified: reason, raw: reason },
  });

  // Second step: summarise what the tools did.
  if (last?.role === "tool") {
    const result = last.content.find((p) => p.type === "tool-result");
    const output =
      result && result.type === "tool-result" && result.output.type === "json"
        ? (result.output.value as Record<string, unknown>)
        : {};
    let reply: string;
    if (result?.toolName === "remember") {
      const nodes = (output.nodes as Array<{ label: string; status: string }>) ?? [];
      const links = (output.links as Array<{ from: string; relation: string; to: string }>) ?? [];
      reply =
        `Noted! I added that to my mindmap:\n\n` +
        nodes.map((n) => `- **${n.label}** (${n.status})`).join("\n") +
        (links.length
          ? `\n\nLinks: ${links.map((l) => `${l.from} *${l.relation.replace(/_/g, " ")}* ${l.to}`).join(", ")}.`
          : "") +
        `\n\n_Demo mode: replies are scripted. Add an AI Gateway key to talk to a real model._`;
    } else {
      const memories = (output.memories as Array<{ label: string; summary: string }>) ?? [];
      reply = memories.length
        ? `Here's what my mindmap says about that:\n\n${memories
            .slice(0, 5)
            .map((m) => `- **${m.label}**${m.summary ? `: ${m.summary}` : ""}`)
            .join("\n")}\n\n_Demo mode: replies are scripted. Add an AI Gateway key to talk to a real model._`
        : `I don't have anything about that in my mindmap yet. Tell me something about yourself, like "my name is Sam and I'm building a chat bot", and watch it appear on the map.\n\n_Demo mode: replies are scripted._`;
    }
    return [{ type: "stream-start", warnings: [] }, ...textParts(reply), finish("stop")];
  }

  const facts = extractFacts(userText);
  const learned = facts.links.length > 0 || facts.nodes[0].summary.includes("name is");
  const call = learned && toolNames.has("remember")
    ? { toolName: "remember", input: facts }
    : toolNames.has("recall")
      ? { toolName: "recall", input: { query: userText || "anything", limit: 6 } }
      : null;

  if (!call) {
    return [
      { type: "stream-start", warnings: [] },
      ...textParts("Hi! I'm running in demo mode without tools."),
      finish("stop"),
    ];
  }
  const plan =
    call.toolName === "remember"
      ? `They're telling me something about themselves. I should save it to my mindmap and link it to what I already know.`
      : `They're asking about "${userText.slice(0, 60)}". Let me check my mindmap for anything related before I answer.`;
  return [
    { type: "stream-start", warnings: [] },
    { type: "reasoning-start", id: "r0" },
    ...plan.split(/(?<= )/).map((delta): LanguageModelV4StreamPart => ({ type: "reasoning-delta", id: "r0", delta })),
    { type: "reasoning-end", id: "r0" },
    {
      type: "tool-call",
      toolCallId: `call_${Math.random().toString(36).slice(2, 10)}`,
      toolName: call.toolName,
      input: JSON.stringify(call.input),
    },
    finish("tool-calls"),
  ];
}

export function createDemoModel(delayMs = 12): LanguageModelV4 {
  return {
    specificationVersion: "v4",
    provider: "mindmahp",
    modelId: "demo",
    supportedUrls: {},
    async doStream(options) {
      return { stream: toStream(respond(options), delayMs) };
    },
    async doGenerate() {
      throw new Error("The demo model only supports streaming.");
    },
  };
}
