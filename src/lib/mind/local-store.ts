import type { Mood, MoodReport } from "@/lib/mood";
import "server-only";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { hybridRank } from "./rank";
import type { EdgeRecordInput, MindStore, NodeRecordInput } from "./store";
import {
  ConflictError,
  DEFAULT_SETTINGS,
  NotFoundError,
  type Conversation,
  type ConversationSummary,
  type MindEdge,
  type MindGraph,
  type MindNode,
  type SearchHit,
  type Settings,
  type Thought,
  type ThoughtInput,
} from "./types";

type StoredNode = MindNode & { embedding: number[] | null };

interface Data {
  version: 1;
  nodes: StoredNode[];
  edges: MindEdge[];
  conversations: Conversation[];
  thoughts?: Thought[];
  moods?: Mood[];
  settings: Settings;
}

const empty = (): Data => ({
  version: 1,
  nodes: [],
  edges: [],
  conversations: [],
  settings: { ...DEFAULT_SETTINGS },
});

const strip = ({ embedding, ...node }: StoredNode): MindNode => {
  void embedding;
  return node;
};

/**
 * A JSON-file store so the app runs with zero setup. All writes are
 * serialised through one queue and written atomically (tmp file + rename).
 */
export class LocalStore implements MindStore {
  readonly kind = "local" as const;
  private file: string;
  private data: Data | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(file = process.env.MINDMAHP_DATA_FILE) {
    // Serverless file systems are read-only except /tmp (and that is ephemeral):
    // fine for a preview, but use Supabase for anything real.
    this.file =
      file ??
      (process.env.VERCEL
        ? path.join("/tmp", "mindmahp", "mind.json")
        : path.join(process.cwd(), ".data", "mind.json"));
  }

  private async load(): Promise<Data> {
    if (this.data) return this.data;
    try {
      const parsed = JSON.parse(await readFile(this.file, "utf8")) as Partial<Data>;
      this.data = {
        ...empty(),
        ...parsed,
        settings: { ...DEFAULT_SETTINGS, ...parsed.settings },
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
      // The separate layout preview starts from sample memories, never real ones.
      this.data =
        process.env.MINDMAHP_SAMPLE === "1"
          ? { ...empty(), ...((await import("./preview-sample.json")).default as unknown as Partial<Data>), settings: { ...DEFAULT_SETTINGS, botName: "Maverick" } }
          : process.env.MINDMAHP_SAMPLE === "fresh"
            ? // The preview starting from nothing: no memories or thoughts, still Maverick.
              { ...empty(), settings: { ...DEFAULT_SETTINGS, botName: "Maverick" } }
            : empty();
    }
    return this.data;
  }

  /** Runs `fn` exclusively, then persists. */
  private mutate<T>(fn: (data: Data) => T | Promise<T>): Promise<T> {
    const run = this.queue.then(async () => {
      const data = await this.load();
      const result = await fn(data);
      await mkdir(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify(data));
      await rename(tmp, this.file);
      return result;
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async read<T>(fn: (data: Data) => T): Promise<T> {
    await this.queue;
    return fn(await this.load());
  }

  getGraph(): Promise<MindGraph> {
    return this.read((d) => ({
      nodes: d.nodes.map(strip),
      edges: [...d.edges],
    }));
  }

  getNode(id: string) {
    return this.read((d) => {
      const n = d.nodes.find((x) => x.id === id);
      return n ? strip(n) : null;
    });
  }

  findNodeByLabel(label: string) {
    const key = label.trim().toLowerCase();
    return this.read((d) => {
      const n = d.nodes.find((x) => x.label.toLowerCase() === key);
      return n ? strip(n) : null;
    });
  }

  createNode(input: NodeRecordInput, embedding: number[] | null) {
    return this.mutate((d) => {
      const key = input.label.toLowerCase();
      if (d.nodes.some((n) => n.label.toLowerCase() === key)) {
        throw new ConflictError(`A node called "${input.label}" already exists`);
      }
      const now = new Date().toISOString();
      const node: StoredNode = {
        id: randomUUID(),
        label: input.label,
        summary: input.summary,
        kind: input.kind,
        tags: input.tags,
        importance: input.importance,
        pinned: input.pinned ?? false,
        accessCount: 0,
        lastAccessedAt: null,
        createdAt: now,
        updatedAt: now,
        embedding,
      };
      d.nodes.push(node);
      return strip(node);
    });
  }

  updateNode(id: string, patch: Partial<NodeRecordInput>, embedding?: number[] | null) {
    return this.mutate((d) => {
      const node = d.nodes.find((n) => n.id === id);
      if (!node) throw new NotFoundError("Node");
      if (patch.label && patch.label.toLowerCase() !== node.label.toLowerCase()) {
        const key = patch.label.toLowerCase();
        if (d.nodes.some((n) => n.id !== id && n.label.toLowerCase() === key)) {
          throw new ConflictError(`A node called "${patch.label}" already exists`);
        }
      }
      for (const [k, v] of Object.entries(patch)) {
        if (v !== undefined) (node as unknown as Record<string, unknown>)[k] = v;
      }
      if (embedding !== undefined) node.embedding = embedding;
      node.updatedAt = new Date().toISOString();
      return strip(node);
    });
  }

  deleteNode(id: string) {
    return this.mutate((d) => {
      const before = d.nodes.length;
      d.nodes = d.nodes.filter((n) => n.id !== id);
      if (d.nodes.length === before) throw new NotFoundError("Node");
      d.edges = d.edges.filter((e) => e.sourceId !== id && e.targetId !== id);
    });
  }

  resetMemories() {
    return this.mutate(async (d) => {
      const result = { memories: d.nodes.length, links: d.edges.length };
      // Keep a copy next to the data file before clearing.
      const dir = path.join(path.dirname(this.file), "memory-resets");
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, `${new Date().toISOString().replace(/[:.]/g, "-")}.json`), JSON.stringify({ nodes: d.nodes, edges: d.edges }));
      d.nodes = [];
      d.edges = [];
      return result;
    });
  }

  getNeighborhood(id: string, depth: number) {
    return this.read((d) => {
      const ids = new Set([id]);
      let frontier = new Set([id]);
      for (let i = 0; i < depth; i++) {
        const next = new Set<string>();
        for (const e of d.edges) {
          if (frontier.has(e.sourceId) && !ids.has(e.targetId)) next.add(e.targetId);
          if (frontier.has(e.targetId) && !ids.has(e.sourceId)) next.add(e.sourceId);
        }
        next.forEach((x) => ids.add(x));
        frontier = next;
      }
      return {
        nodes: d.nodes.filter((n) => ids.has(n.id)).map(strip),
        edges: d.edges.filter((e) => ids.has(e.sourceId) && ids.has(e.targetId)),
      };
    });
  }

  createEdge(input: EdgeRecordInput) {
    return this.mutate((d) => {
      if (input.sourceId === input.targetId) {
        throw new ConflictError("A node can't link to itself");
      }
      for (const nid of [input.sourceId, input.targetId]) {
        if (!d.nodes.some((n) => n.id === nid)) throw new NotFoundError("Node");
      }
      const existing = d.edges.find(
        (e) =>
          e.sourceId === input.sourceId &&
          e.targetId === input.targetId &&
          e.relation === input.relation,
      );
      if (existing) return existing;
      const edge: MindEdge = {
        id: randomUUID(),
        ...input,
        createdAt: new Date().toISOString(),
      };
      d.edges.push(edge);
      return edge;
    });
  }

  deleteEdge(id: string) {
    return this.mutate((d) => {
      const before = d.edges.length;
      d.edges = d.edges.filter((e) => e.id !== id);
      if (d.edges.length === before) throw new NotFoundError("Link");
    });
  }

  search(query: string, embedding: number[] | null, limit: number) {
    return this.read((d): SearchHit[] =>
      hybridRank(d.nodes, query, embedding, limit).map(({ doc, score, similarity, textMatch }) => ({
        id: doc.id,
        label: doc.label,
        summary: doc.summary,
        kind: doc.kind,
        tags: doc.tags,
        importance: doc.importance,
        score,
        similarity,
        textMatch,
      })),
    );
  }

  async touch(ids: string[]) {
    if (ids.length === 0) return;
    const set = new Set(ids);
    await this.mutate((d) => {
      const now = new Date().toISOString();
      for (const n of d.nodes) {
        if (set.has(n.id)) {
          n.accessCount += 1;
          n.lastAccessedAt = now;
        }
      }
    });
  }

  getSettings() {
    return this.read((d) => ({ ...d.settings }));
  }

  saveSettings(settings: Settings) {
    return this.mutate((d) => {
      d.settings = { ...settings };
      return { ...settings };
    });
  }

  listConversations() {
    return this.read((d): ConversationSummary[] =>
      [...d.conversations]
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .map(({ id, title, updatedAt }) => ({ id, title, updatedAt })),
    );
  }

  recentConversationMessages(limit: number) {
    return this.read((d) =>
      [...d.conversations]
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, limit)
        .map((c) => ({ id: c.id, messages: c.messages ?? [] })),
    );
  }

  getConversation(id: string) {
    return this.read((d) => d.conversations.find((c) => c.id === id) ?? null);
  }

  saveConversation(id: string, title: string, messages: unknown[]) {
    return this.mutate((d) => {
      const now = new Date().toISOString();
      const existing = d.conversations.find((c) => c.id === id);
      if (existing) {
        existing.messages = messages;
        existing.updatedAt = now;
        if (existing.title === "New chat") existing.title = title;
      } else {
        d.conversations.push({ id, title, messages, createdAt: now, updatedAt: now });
      }
    });
  }

  deleteConversation(id: string) {
    return this.mutate((d) => {
      d.conversations = d.conversations.filter((c) => c.id !== id);
    });
  }

  listThoughts(limit: number) {
    return this.read((d) =>
      [...(d.thoughts ?? [])]
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, limit)
        .map((t) => ({ ...t, kind: t.kind ?? "memory", feeling: t.feeling ?? null })),
    );
  }

  listMoods(limit: number) {
    return this.read((d) => [...(d.moods ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit));
  }

  addMood(report: MoodReport, source: Mood["source"]) {
    return this.mutate((d) => {
      const mood: Mood = { ...report, source, createdAt: new Date().toISOString() };
      d.moods = [...(d.moods ?? []), mood].slice(-500);
      return mood;
    });
  }

  addThought(input: ThoughtInput) {
    return this.mutate((d) => {
      const thought: Thought = {
        id: randomUUID(),
        ...input,
        kind: input.kind ?? "memory",
        feeling: input.feeling ?? null,
        createdAt: new Date().toISOString(),
      };
      d.thoughts = [...(d.thoughts ?? []), thought].slice(-500);
      return thought;
    });
  }

  thoughtStats(sinceIso: string) {
    return this.read((d) => {
      const list = d.thoughts ?? [];
      const lastAt = list.reduce<string | null>((m, t) => (!m || t.createdAt > m ? t.createdAt : m), null);
      return { count: list.filter((t) => t.createdAt >= sinceIso).length, lastAt };
    });
  }
}
