import "server-only";
import { embed } from "ai";
import { getStore, type MindStore } from "./store";
import {
  NotFoundError,
  nodeInputSchema,
  type MindEdge,
  type MindNode,
  type NodeInput,
  type NodeKind,
  type SearchHit,
} from "./types";

const EMBEDDING_MODEL = process.env.EMBEDDING_MODEL ?? "openai/text-embedding-3-small";

/** True when model calls can go through the AI Gateway. */
export function isGatewayConfigured() {
  return Boolean(
    process.env.AI_GATEWAY_API_KEY || process.env.VERCEL_OIDC_TOKEN || process.env.VERCEL,
  );
}

export function isMockMode() {
  return process.env.MOCK_AI === "1" || (!isGatewayConfigured() && process.env.NODE_ENV !== "production");
}

let embeddingsDisabledUntil = 0;

/**
 * Embeds text for semantic search. Never throws: memory still works with
 * lexical search if embeddings are unavailable. After a failure, embedding is
 * skipped for a minute so a broken key doesn't slow every request down.
 */
export async function embedText(text: string): Promise<number[] | null> {
  if (isMockMode() || Date.now() < embeddingsDisabledUntil) return null;
  try {
    const { embedding } = await embed({
      model: EMBEDDING_MODEL,
      value: text.slice(0, 8000),
      abortSignal: AbortSignal.timeout(8000),
      maxRetries: 1,
    });
    return embedding;
  } catch (err) {
    embeddingsDisabledUntil = Date.now() + 60_000;
    console.warn("[mindmahp] embedding failed, falling back to lexical search:", err);
    return null;
  }
}

const nodeText = (n: { label: string; kind: string; summary: string; tags: string[] }) =>
  `${n.label} (${n.kind})${n.summary ? `: ${n.summary}` : ""}${
    n.tags.length ? ` [${n.tags.join(", ")}]` : ""
  }`;

export type NodeChange = { id: string; label: string; status: "created" | "updated" };

/**
 * Creates a node, or merges into the existing node with the same label
 * (case-insensitive): tags are unioned, importance takes the max, and a new
 * non-empty summary replaces the old one.
 */
export async function upsertNode(raw: NodeInput, store?: MindStore): Promise<{ node: MindNode; change: NodeChange }> {
  const db = store ?? (await getStore());
  const input = nodeInputSchema.parse(raw);
  const existing = await db.findNodeByLabel(input.label);

  if (!existing) {
    const embedding = await embedText(nodeText(input));
    try {
      const node = await db.createNode(input, embedding);
      return { node, change: { id: node.id, label: node.label, status: "created" } };
    } catch (err) {
      // Lost a race with a concurrent insert of the same label: merge instead.
      const again = await db.findNodeByLabel(input.label);
      if (!again) throw err;
      return mergeInto(db, again, input);
    }
  }
  return mergeInto(db, existing, input);
}

async function mergeInto(
  db: MindStore,
  existing: MindNode,
  input: ReturnType<typeof nodeInputSchema.parse>,
) {
  const merged = {
    summary: input.summary || existing.summary,
    kind: input.kind === "concept" && existing.kind !== "concept" ? existing.kind : input.kind,
    tags: [...new Set([...existing.tags, ...input.tags])].slice(0, 12),
    importance: Math.max(existing.importance, input.importance),
    ...(input.pinned !== undefined ? { pinned: input.pinned } : {}),
  };
  const textChanged =
    merged.summary !== existing.summary ||
    merged.kind !== existing.kind ||
    merged.tags.join() !== existing.tags.join();
  const embedding = textChanged
    ? await embedText(nodeText({ label: existing.label, ...merged }))
    : undefined;
  const node = await db.updateNode(existing.id, merged, embedding ?? undefined);
  return { node, change: { id: node.id, label: node.label, status: "updated" as const } };
}

/** Updates a node by id, re-embedding when its text changes. */
export async function patchNode(
  id: string,
  patch: Partial<{
    label: string;
    summary: string;
    kind: NodeKind;
    tags: string[];
    importance: number;
    pinned: boolean;
  }>,
) {
  const db = await getStore();
  const current = await db.getNode(id);
  if (!current) throw new NotFoundError("Node");
  const next = { ...current, ...patch };
  const textChanged =
    next.label !== current.label ||
    next.summary !== current.summary ||
    next.kind !== current.kind ||
    next.tags.join() !== current.tags.join();
  const embedding = textChanged ? await embedText(nodeText(next)) : undefined;
  return db.updateNode(id, patch, embedding ?? undefined);
}

/** Finds a node by exact label, or else the best search hit above a threshold. */
export async function resolveNode(labelOrId: string): Promise<MindNode | null> {
  const db = await getStore();
  if (/^[0-9a-f-]{36}$/i.test(labelOrId)) {
    const byId = await db.getNode(labelOrId);
    if (byId) return byId;
  }
  return db.findNodeByLabel(labelOrId);
}

export async function link(
  sourceId: string,
  targetId: string,
  relation: string,
  weight = 1,
): Promise<MindEdge> {
  const db = await getStore();
  return db.createEdge({ sourceId, targetId, relation, weight });
}

export async function recall(query: string, limit = 8): Promise<SearchHit[]> {
  const db = await getStore();
  const trimmed = query.trim();
  if (!trimmed) return [];
  const embedding = await embedText(trimmed);
  const hits = await db.search(trimmed, embedding, limit);
  // Fire and forget: recall stats are nice-to-have.
  db.touch(hits.map((h) => h.id)).catch(() => undefined);
  return hits;
}

/**
 * Memory context for the system prompt: the best matches for the latest user
 * message, each with its direct links so the model sees structure, not just facts.
 */
export async function buildMemoryContext(query: string, limit = 8) {
  const hits = await recall(query, limit);
  if (hits.length === 0) return { hits, text: "" };
  const db = await getStore();
  const graph = await db.getGraph();
  const labelOf = new Map(graph.nodes.map((n) => [n.id, n.label]));
  const lines = hits.map((h) => {
    const rels = graph.edges
      .filter((e) => e.sourceId === h.id || e.targetId === h.id)
      .slice(0, 6)
      .map((e) =>
        e.sourceId === h.id
          ? `${e.relation} → ${labelOf.get(e.targetId)}`
          : `${labelOf.get(e.sourceId)} ${e.relation} → this`,
      );
    return `- **${h.label}** (${h.kind}, importance ${h.importance})${
      h.summary ? `: ${h.summary}` : ""
    }${rels.length ? `\n  links: ${rels.join("; ")}` : ""}`;
  });
  return { hits, text: lines.join("\n") };
}
