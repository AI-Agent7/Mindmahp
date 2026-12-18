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
  saveConversation(id: string, title: string, messages: unknown[]): Promise<void>;
  deleteConversation(id: string): Promise<void>;
}

let cached: Promise<MindStore> | null = null;

export function isSupabaseConfigured() {
  return Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
}

/** The configured store. Supabase when its env vars are set, else a local file. */
export function getStore(): Promise<MindStore> {
  if (!cached) {
    cached = (async () => {
      if (isSupabaseConfigured()) {
        const { SupabaseStore } = await import("./supabase-store");
        return new SupabaseStore(
          process.env.SUPABASE_URL!,
          process.env.SUPABASE_SERVICE_ROLE_KEY!,
        );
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
