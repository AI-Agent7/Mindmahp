import { z } from "zod";

export const NODE_KINDS = [
  "concept",
  "person",
  "project",
  "fact",
  "preference",
  "event",
  "idea",
  "task",
  "place",
  "resource",
] as const;

export type NodeKind = (typeof NODE_KINDS)[number];

export interface MindNode {
  id: string;
  label: string;
  summary: string;
  kind: NodeKind;
  tags: string[];
  importance: number; // 1–5
  pinned: boolean;
  accessCount: number;
  lastAccessedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MindEdge {
  id: string;
  sourceId: string;
  targetId: string;
  relation: string;
  weight: number;
  createdAt: string;
}

export interface MindGraph {
  nodes: MindNode[];
  edges: MindEdge[];
  /**
   * Thoughts and replies, each tied to the one memory it drew on (only where
   * the app recorded which memory that was). Drawn as a point with one line.
   */
  traces?: MindTrace[];
}

export interface MindTrace {
  id: string;
  nodeId: string;
  kind: "thought" | "reply";
  at: string;
}

export interface SearchHit {
  id: string;
  label: string;
  summary: string;
  kind: NodeKind;
  tags: string[];
  importance: number;
  score: number;
  /** Cosine similarity to the query (null when no embedding was available). */
  similarity?: number | null;
  /** True when the query's words matched the memory's text or label. */
  textMatch?: boolean;
}

export interface Settings {
  botName: string;
  instructions: string;
  model: string;
  autoMemory: boolean;
}

/**
 * Something the bot thought to itself. Kept apart from the mindmap: a thought
 * is a musing, never a fact, so it is never recalled as memory.
 */
export type ThoughtTrigger = "idle" | "scheduled";

/** What a thought is about: a memory, himself, or an earlier thought. */
export type ThoughtKind = "memory" | "self" | "thread";

export interface Thought {
  id: string;
  text: string;
  /** Memories the thought was about (they light up on the map). */
  nodeIds: string[];
  trigger: ThoughtTrigger;
  kind: ThoughtKind;
  /** How he felt while thinking it. */
  feeling: string | null;
  createdAt: string;
}

export interface ThoughtInput {
  text: string;
  nodeIds: string[];
  trigger: ThoughtTrigger;
  kind?: ThoughtKind;
  feeling?: string | null;
}

export interface ConversationSummary {
  id: string;
  title: string;
  updatedAt: string;
}

export interface Conversation extends ConversationSummary {
  messages: unknown[];
  createdAt: string;
}

// ─── Validation shared by the API routes and the agent's tools ─────────────

export const labelSchema = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .describe("Short, canonical name for the node, e.g. 'Samuel' or 'Rust'");

export const nodeInputSchema = z.object({
  label: labelSchema,
  summary: z
    .string()
    .trim()
    .max(4000)
    .default("")
    .describe("What you know about it, in one to three sentences"),
  kind: z.enum(NODE_KINDS).default("concept"),
  tags: z
    .array(z.string().trim().toLowerCase().min(1).max(40))
    .max(12)
    .default([]),
  importance: z.number().int().min(1).max(5).default(3),
  pinned: z.boolean().optional(),
});
export type NodeInput = z.input<typeof nodeInputSchema>;

export const nodePatchSchema = nodeInputSchema
  .partial()
  .extend({ pinned: z.boolean().optional() });
export type NodePatch = z.infer<typeof nodePatchSchema>;

export const relationSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(60)
  .transform((s) => s.replace(/\s+/g, "_"))
  .describe("Verb phrase in snake_case, e.g. 'works_on', 'likes', 'part_of'");

export const edgeInputSchema = z.object({
  sourceId: z.string().uuid(),
  targetId: z.string().uuid(),
  relation: relationSchema.default("related_to"),
  weight: z.number().min(0.1).max(10).default(1),
});
export type EdgeInput = z.input<typeof edgeInputSchema>;

export const settingsSchema = z.object({
  botName: z.string().trim().min(1).max(40),
  instructions: z.string().max(8000),
  model: z
    .string()
    .trim()
    .regex(/^[a-z0-9-]+\/[A-Za-z0-9._:-]+$/, "Use a provider/model id"),
  autoMemory: z.boolean(),
});

export const conversationIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

export const DEFAULT_SETTINGS: Settings = {
  botName: "Mindmahp",
  instructions: "",
  model: "anthropic/claude-sonnet-5.5",
  autoMemory: true,
};

export class NotFoundError extends Error {
  constructor(what: string) {
    super(`${what} not found`);
    this.name = "NotFoundError";
  }
}

/** Something the app needs isn't set up yet; the message says what, plainly. */
export class NotReadyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotReadyError";
  }
}

export class ConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConflictError";
  }
}
