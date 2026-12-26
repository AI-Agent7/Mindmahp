import type { Mood, MoodReport } from "@/lib/mood";
import "server-only";
import type {
  Conversation,
  ConversationSummary,
  MindEdge,
  MindGraph,
  MindNode,
  NodeKind,
  SearchHit,
  Settings,
  Thought,
  ThoughtInput,
} from "./types";

/** Fields a store needs to create a node (already validated + normalised). */
export interface NodeRecordInput {
  label: string;
  summary: string;
  kind: NodeKind;
  tags: string[];
  importance: number;
  pinned?: boolean;
}

export interface EdgeRecordInput {
  sourceId: string;
  targetId: string;
  relation: string;
  weight: number;
}

/**
 * Persistence for the mindmap, chats and settings. Two implementations:
 * Supabase (production) and a JSON file (zero-config local development).
 */
export interface MindStore {
  readonly kind: "supabase" | "local";

  getGraph(): Promise<MindGraph>;
  getNode(id: string): Promise<MindNode | null>;
  findNodeByLabel(label: string): Promise<MindNode | null>;
  createNode(input: NodeRecordInput, embedding: number[] | null): Promise<MindNode>;
  updateNode(
    id: string,
    patch: Partial<NodeRecordInput>,
    embedding?: number[] | null,
  ): Promise<MindNode>;
  deleteNode(id: string): Promise<void>;
  /**
   * Clears every memory and connection, after keeping a private copy.
   * Thoughts, moods, chats and settings are untouched.
   */
  resetMemories(): Promise<{ memories: number; links: number }>;
  /** Nodes within `depth` hops of `id`, plus the edges between them. */
  getNeighborhood(id: string, depth: number): Promise<MindGraph>;

  /** Creates the edge, or returns the existing one with the same triple. */
  createEdge(input: EdgeRecordInput): Promise<MindEdge>;
  deleteEdge(id: string): Promise<void>;

  /** Hybrid semantic + lexical search. `embedding` may be null. */
  search(query: string, embedding: number[] | null, limit: number): Promise<SearchHit[]>;
  /** Records that nodes were recalled. */
  touch(ids: string[]): Promise<void>;

  getSettings(): Promise<Settings>;
  saveSettings(settings: Settings): Promise<Settings>;

  listConversations(): Promise<ConversationSummary[]>;
  getConversation(id: string): Promise<Conversation | null>;
  /** The messages of the most recently updated conversations. */
  recentConversationMessages(limit: number): Promise<{ id: string; messages: unknown[] }[]>;
  saveConversation(id: string, title: string, messages: unknown[]): Promise<void>;
  deleteConversation(id: string): Promise<void>;

  /** Newest first. */
  listThoughts(limit: number): Promise<Thought[]>;
  addThought(input: ThoughtInput): Promise<Thought>;
  /** How many thoughts since `sinceIso`, and when the newest one was. */
  thoughtStats(sinceIso: string): Promise<{ count: number; lastAt: string | null }>;

  /** Newest first; the first is how he feels now. */
  listMoods(limit: number): Promise<Mood[]>;
  addMood(report: MoodReport, source: Mood["source"]): Promise<Mood>;
}

let cached: Promise<MindStore> | null = null;

/**
 * Supabase credentials. Either the service-role/secret key (full access), or a
 * publishable key plus MINDMAHP_DB_SECRET, which the RLS policies in
 * supabase/migrations/20261222000000_shared_secret_access.sql check.
 */
function supabaseConfig() {
  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  const secret = process.env.MINDMAHP_DB_SECRET;
  if (!url) return null;
  if (serviceKey) return { url, key: serviceKey, secret };
  if (publishableKey && secret) return { url, key: publishableKey, secret };
  return null;
}

export function isSupabaseConfigured() {
  return supabaseConfig() !== null;
}

/** The configured store. Supabase when its env vars are set, else a local file. */
export function getStore(): Promise<MindStore> {
  if (!cached) {
    cached = (async () => {
      const config = supabaseConfig();
      if (config) {
        const { SupabaseStore } = await import("./supabase-store");
        return new SupabaseStore(config.url, config.key, config.secret);
      }
      const { LocalStore } = await import("./local-store");
      return new LocalStore();
    })();
    cached.catch(() => {
      cached = null;
    });
  }
  return cached;
}
