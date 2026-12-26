import type { Mood, MoodReport } from "@/lib/mood";
import "server-only";
import { createClient, type PostgrestError, type SupabaseClient } from "@supabase/supabase-js";
import type { EdgeRecordInput, MindStore, NodeRecordInput } from "./store";
import {
  ConflictError,
  DEFAULT_SETTINGS,
  NotFoundError,
  NotReadyError,
  type Conversation,
  type ConversationSummary,
  type MindEdge,
  type MindGraph,
  type MindNode,
  type NodeKind,
  type SearchHit,
  type Settings,
  type Thought,
  type ThoughtInput,
  type ThoughtKind,
  type ThoughtTrigger,
} from "./types";

const NODE_COLUMNS =
  "id,label,summary,kind,tags,importance,pinned,access_count,last_accessed_at,created_at,updated_at";
const EDGE_COLUMNS = "id,source_id,target_id,relation,weight,created_at";

interface NodeRow {
  id: string;
  label: string;
  summary: string;
  kind: NodeKind;
  tags: string[];
  importance: number;
  pinned: boolean;
  access_count: number;
  last_accessed_at: string | null;
  created_at: string;
  updated_at: string;
}

interface EdgeRow {
  id: string;
  source_id: string;
  target_id: string;
  relation: string;
  weight: number;
  created_at: string;
}

const toNode = (r: NodeRow): MindNode => ({
  id: r.id,
  label: r.label,
  summary: r.summary,
  kind: r.kind,
  tags: r.tags ?? [],
  importance: r.importance,
  pinned: r.pinned,
  accessCount: r.access_count,
  lastAccessedAt: r.last_accessed_at,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const toEdge = (r: EdgeRow): MindEdge => ({
  id: r.id,
  sourceId: r.source_id,
  targetId: r.target_id,
  relation: r.relation,
  weight: r.weight,
  createdAt: r.created_at,
});

/** pgvector accepts the text form "[0.1,0.2,...]". */
const vec = (e: number[] | null) => (e ? `[${e.join(",")}]` : null);

function fail(error: PostgrestError, what = "Record"): never {
  if (error.code === "23505") throw new ConflictError(`${what} already exists`);
  if (error.code === "23503") throw new NotFoundError("Node");
  if (error.code === "23514") throw new ConflictError(`Invalid ${what.toLowerCase()}: ${error.message}`);
  throw new Error(`Supabase: ${error.message}`);
}

export class SupabaseStore implements MindStore {
  readonly kind = "supabase" as const;
  private db: SupabaseClient;

  constructor(url: string, apiKey: string, appSecret?: string) {
    this.db = createClient(url, apiKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: appSecret ? { headers: { "x-mindmahp-secret": appSecret } } : undefined,
    });
  }

  async getGraph(): Promise<MindGraph> {
    const [nodes, edges] = await Promise.all([
      this.db.from("nodes").select(NODE_COLUMNS).order("created_at").limit(5000),
      this.db.from("edges").select(EDGE_COLUMNS).limit(20000),
    ]);
    if (nodes.error) fail(nodes.error);
    if (edges.error) fail(edges.error);
    return {
      nodes: (nodes.data as NodeRow[]).map(toNode),
      edges: (edges.data as EdgeRow[]).map(toEdge),
    };
  }

  async getNode(id: string) {
    const { data, error } = await this.db
      .from("nodes")
      .select(NODE_COLUMNS)
      .eq("id", id)
      .maybeSingle();
    if (error) fail(error);
    return data ? toNode(data as NodeRow) : null;
  }

  async findNodeByLabel(label: string) {
    // ilike without wildcards = case-insensitive equality; escape its metacharacters.
    const pattern = label.trim().replace(/[\\%_]/g, (c) => `\\${c}`);
    const { data, error } = await this.db
      .from("nodes")
      .select(NODE_COLUMNS)
      .ilike("label", pattern)
      .limit(1)
      .maybeSingle();
    if (error) fail(error);
    return data ? toNode(data as NodeRow) : null;
  }

  async createNode(input: NodeRecordInput, embedding: number[] | null) {
    const { data, error } = await this.db
      .from("nodes")
      .insert({
        label: input.label,
        summary: input.summary,
        kind: input.kind,
        tags: input.tags,
        importance: input.importance,
        pinned: input.pinned ?? false,
        embedding: vec(embedding),
      })
      .select(NODE_COLUMNS)
      .single();
    if (error) fail(error, `A node called "${input.label}"`);
    return toNode(data as NodeRow);
  }

  async updateNode(id: string, patch: Partial<NodeRecordInput>, embedding?: number[] | null) {
    const row: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(patch)) if (v !== undefined) row[k] = v;
    if (embedding !== undefined) row.embedding = vec(embedding);
    const { data, error } = await this.db
      .from("nodes")
      .update(row)
      .eq("id", id)
      .select(NODE_COLUMNS)
      .maybeSingle();
    if (error) fail(error, `A node called "${patch.label}"`);
    if (!data) throw new NotFoundError("Node");
    return toNode(data as NodeRow);
  }

  async deleteNode(id: string) {
    const { data, error } = await this.db.from("nodes").delete().eq("id", id).select("id");
    if (error) fail(error);
    if (!data?.length) throw new NotFoundError("Node");
  }

  async resetMemories() {
    // One transaction in the database: copy to private.memory_resets, then clear.
    const { data, error } = await this.db.rpc("reset_memories");
    if (error?.code === "PGRST202") {
      throw new NotReadyError(
        "Clearing isn't switched on yet: it needs one approval in the database first. Nothing was deleted.",
      );
    }
    if (error) fail(error);
    const r = data as { memories: number; links: number };
    return { memories: r.memories, links: r.links };
  }

  async getNeighborhood(id: string, depth: number): Promise<MindGraph> {
    const ids = new Set([id]);
    let frontier = [id];
    const edges = new Map<string, MindEdge>();
    for (let i = 0; i < depth && frontier.length; i++) {
      const list = frontier.join(",");
      const { data, error } = await this.db
        .from("edges")
        .select(EDGE_COLUMNS)
        .or(`source_id.in.(${list}),target_id.in.(${list})`)
        .limit(500);
      if (error) fail(error);
      const next: string[] = [];
      for (const row of data as EdgeRow[]) {
        const e = toEdge(row);
        edges.set(e.id, e);
        for (const nid of [e.sourceId, e.targetId]) {
          if (!ids.has(nid)) {
            ids.add(nid);
            next.push(nid);
          }
        }
      }
      frontier = next;
    }
    const { data, error } = await this.db
      .from("nodes")
      .select(NODE_COLUMNS)
      .in("id", [...ids]);
    if (error) fail(error);
    return {
      nodes: (data as NodeRow[]).map(toNode),
      edges: [...edges.values()].filter((e) => ids.has(e.sourceId) && ids.has(e.targetId)),
    };
  }

  async createEdge(input: EdgeRecordInput) {
    const { data, error } = await this.db
      .from("edges")
      .upsert(
        {
          source_id: input.sourceId,
          target_id: input.targetId,
          relation: input.relation,
          weight: input.weight,
        },
        { onConflict: "source_id,target_id,relation" },
      )
      .select(EDGE_COLUMNS)
      .single();
    if (error) fail(error, "Link");
    return toEdge(data as EdgeRow);
  }

  async deleteEdge(id: string) {
    const { data, error } = await this.db.from("edges").delete().eq("id", id).select("id");
    if (error) fail(error);
    if (!data?.length) throw new NotFoundError("Link");
  }

  async search(query: string, embedding: number[] | null, limit: number): Promise<SearchHit[]> {
    const { data, error } = await this.db.rpc("search_nodes_v2", {
      query_text: query,
      query_embedding: vec(embedding),
      match_count: limit,
    });
    if (error) fail(error);
    return (
      data as Array<Omit<SearchHit, "textMatch"> & { text_match?: boolean | null }>
    ).map(({ text_match, ...r }) => ({
      ...r,
      tags: r.tags ?? [],
      similarity: r.similarity ?? null,
      textMatch: Boolean(text_match),
    }));
  }

  async touch(ids: string[]) {
    if (ids.length === 0) return;
    const { error } = await this.db.rpc("touch_nodes", { node_ids: ids });
    if (error) fail(error);
  }

  async getSettings(): Promise<Settings> {
    const { data, error } = await this.db
      .from("settings")
      .select("bot_name,instructions,model,auto_memory")
      .eq("id", "default")
      .maybeSingle();
    if (error) fail(error);
    if (!data) return { ...DEFAULT_SETTINGS };
    return {
      botName: data.bot_name,
      instructions: data.instructions,
      model: data.model,
      autoMemory: data.auto_memory,
    };
  }

  async saveSettings(s: Settings) {
    const { error } = await this.db.from("settings").upsert({
      id: "default",
      bot_name: s.botName,
      instructions: s.instructions,
      model: s.model,
      auto_memory: s.autoMemory,
    });
    if (error) fail(error);
    return s;
  }

  async listConversations(): Promise<ConversationSummary[]> {
    const { data, error } = await this.db
      .from("conversations")
      .select("id,title,updated_at")
      .order("updated_at", { ascending: false })
      .limit(200);
    if (error) fail(error);
    return data.map((r) => ({ id: r.id, title: r.title, updatedAt: r.updated_at }));
  }

  async recentConversationMessages(limit: number) {
    const { data, error } = await this.db
      .from("conversations")
      .select("id,messages")
      .order("updated_at", { ascending: false })
      .limit(limit);
    if (error) fail(error);
    return data.map((r) => ({ id: r.id as string, messages: (r.messages as unknown[]) ?? [] }));
  }

  async getConversation(id: string): Promise<Conversation | null> {
    const { data, error } = await this.db
      .from("conversations")
      .select("id,title,messages,created_at,updated_at")
      .eq("id", id)
      .maybeSingle();
    if (error) fail(error);
    if (!data) return null;
    return {
      id: data.id,
      title: data.title,
      messages: data.messages ?? [],
      createdAt: data.created_at,
      updatedAt: data.updated_at,
    };
  }

  async saveConversation(id: string, title: string, messages: unknown[]) {
    // Keep a title the user (or an earlier turn) already set.
    const { data: existing, error: readError } = await this.db
      .from("conversations")
      .select("title")
      .eq("id", id)
      .maybeSingle();
    if (readError) fail(readError);
    const { error } = await this.db.from("conversations").upsert({
      id,
      title: existing && existing.title !== "New chat" ? existing.title : title,
      messages,
    });
    if (error) fail(error);
  }

  async deleteConversation(id: string) {
    const { error } = await this.db.from("conversations").delete().eq("id", id);
    if (error) fail(error);
  }

  async listThoughts(limit: number): Promise<Thought[]> {
    const { data, error } = await this.db
      .from("thoughts")
      .select(THOUGHT_COLS)
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error) fail(error);
    return data.map(toThought);
  }

  async addThought(input: ThoughtInput) {
    const { data, error } = await this.db
      .from("thoughts")
      .insert({
        text: input.text,
        node_ids: input.nodeIds,
        trigger: input.trigger,
        kind: input.kind ?? "memory",
        feeling: input.feeling ?? null,
      })
      .select(THOUGHT_COLS)
      .single();
    if (error) fail(error);
    return toThought(data);
  }

  async thoughtStats(sinceIso: string) {
    const [recent, last] = await Promise.all([
      this.db.from("thoughts").select("id", { count: "exact", head: true }).gte("created_at", sinceIso),
      this.db.from("thoughts").select("created_at").order("created_at", { ascending: false }).limit(1).maybeSingle(),
    ]);
    if (recent.error) fail(recent.error);
    if (last.error) fail(last.error);
    return { count: recent.count ?? 0, lastAt: (last.data?.created_at as string | undefined) ?? null };
  }

  async listMoods(limit: number): Promise<Mood[]> {
    const { data, error } = await this.db
      .from("moods")
      .select(MOOD_COLS)
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error) fail(error);
    return data.map(toMood);
  }

  async addMood(report: MoodReport, source: Mood["source"]) {
    const { data, error } = await this.db
      .from("moods")
      .insert({ feeling: report.feeling, intensity: report.intensity, reason: report.reason, source })
      .select(MOOD_COLS)
      .single();
    if (error) fail(error);
    return toMood(data);
  }
}

const THOUGHT_COLS = "id,text,node_ids,trigger,kind,feeling,created_at";
const MOOD_COLS = "feeling,intensity,reason,source,created_at";

interface MoodRow {
  feeling: string;
  intensity: number;
  reason: string;
  source: Mood["source"];
  created_at: string;
}

const toMood = (r: MoodRow): Mood => ({
  feeling: r.feeling as Mood["feeling"],
  intensity: r.intensity,
  reason: r.reason,
  source: r.source,
  createdAt: r.created_at,
});

interface ThoughtRow {
  id: string;
  text: string;
  node_ids: string[] | null;
  trigger: ThoughtTrigger;
  kind: ThoughtKind | null;
  feeling: string | null;
  created_at: string;
}

const toThought = (r: ThoughtRow): Thought => ({
  id: r.id,
  text: r.text,
  nodeIds: r.node_ids ?? [],
  trigger: r.trigger,
  kind: r.kind ?? "memory",
  feeling: r.feeling ?? null,
  createdAt: r.created_at,
});
