import type { Mood } from "@/lib/mood";
import type {
  Conversation,
  ConversationSummary,
  MindEdge,
  MindGraph,
  MindNode,
  NodeKind,
  Settings,
  Thought,
} from "@/lib/mind/types";

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { "content-type": "application/json", ...init?.headers },
  });
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = Array.isArray(body.issues) ? `: ${body.issues.join(", ")}` : "";
    throw new ApiError(`${body.error ?? res.statusText}${detail}`, res.status);
  }
  return body as T;
}

export interface ServerStatus {
  storage: "supabase" | "local";
  demo: boolean;
  webSearch: boolean;
  provider?: "google" | "gateway" | "demo";
}

export type NodeEditable = {
  label: string;
  summary: string;
  kind: NodeKind;
  tags: string[];
  importance: number;
  pinned: boolean;
};

export const api = {
  status: () => request<ServerStatus>("/api/status"),
  graph: () => request<MindGraph>("/api/graph"),
  createNode: (input: Partial<NodeEditable> & { label: string }) =>
    request<MindNode>("/api/nodes", { method: "POST", body: JSON.stringify(input) }),
  updateNode: (id: string, patch: Partial<NodeEditable>) =>
    request<MindNode>(`/api/nodes/${id}`, { method: "PATCH", body: JSON.stringify(patch) }),
  deleteNode: (id: string) => request<void>(`/api/nodes/${id}`, { method: "DELETE" }),
  createEdge: (input: { sourceId: string; targetId: string; relation: string }) =>
    request<MindEdge>("/api/edges", { method: "POST", body: JSON.stringify(input) }),
  deleteEdge: (id: string) => request<void>(`/api/edges/${id}`, { method: "DELETE" }),
  conversations: () => request<ConversationSummary[]>("/api/conversations"),
  conversation: (id: string) => request<Conversation>(`/api/conversations/${id}`),
  deleteConversation: (id: string) =>
    request<void>(`/api/conversations/${id}`, { method: "DELETE" }),
  thoughts: () => request<Thought[]>("/api/thoughts"),
  moods: () => request<Mood[]>("/api/mood"),
  resetMemories: () =>
    request<{ memories: number; links: number }>("/api/memories/reset", {
      method: "POST",
      body: JSON.stringify({ confirm: "clear-memories" }),
    }),
  settings: () => request<Settings>("/api/settings"),
  saveSettings: (s: Partial<Settings>) =>
    request<Settings>("/api/settings", { method: "PUT", body: JSON.stringify(s) }),
};
