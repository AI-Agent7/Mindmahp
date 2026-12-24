import "server-only";
import { embed } from "ai";
import { aiProvider, resolveEmbeddingModel } from "@/lib/ai/models";
import { relevantHits } from "./rank";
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

export function isMockMode() {
  return aiProvider() === "demo";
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
    const { model, providerOptions } = resolveEmbeddingModel();
    const { embedding } = await embed({
      model,
      providerOptions,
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
  // Only memories that really relate to the question count as recalled; the
  // rest were merely ranked, and must not be fed to the model or lit up.
  const hits = relevantHits(await db.search(trimmed, embedding, limit));
  // Fire and forget: recall stats are nice-to-have.
  db.touch(hits.map((h) => h.id)).catch(() => undefined);
  return hits;
}

/** A stored connection that recall followed from a recalled memory. */
export interface FollowedLink {
  id: string;
  from: string;
  fromId: string;
  relation: string;
  to: string;
  toId: string;
}

const LINKS_PER_MEMORY = 6;

/**
 * Recall, then follow each recalled memory's stored connections one step, so
 * the model sees structure and the app can show exactly which lines were used.
 */
export async function recallWithLinks(query: string, limit = 8) {
  const hits = await recall(query, limit);
  if (hits.length === 0) return { hits, links: [] as FollowedLink[] };
  const db = await getStore();
  const graph = await db.getGraph();
  const labelOf = new Map(graph.nodes.map((n) => [n.id, n.label]));
  const hitIds = new Set(hits.map((h) => h.id));
  const seen = new Set<string>();
  const links: FollowedLink[] = [];
  for (const h of hits) {
    const touching = graph.edges
      .filter((e) => e.sourceId === h.id || e.targetId === h.id)
      // Links between two recalled memories first, then the strongest.
      .sort(
        (a, b) =>
          Number(hitIds.has(b.sourceId) && hitIds.has(b.targetId)) -
            Number(hitIds.has(a.sourceId) && hitIds.has(a.targetId)) || b.weight - a.weight,
      )
      .slice(0, LINKS_PER_MEMORY);
    for (const e of touching) {
      if (seen.has(e.id)) continue;
      seen.add(e.id);
      links.push({
        id: e.id,
        from: labelOf.get(e.sourceId) ?? "?",
        fromId: e.sourceId,
        relation: e.relation,
        to: labelOf.get(e.targetId) ?? "?",
        toId: e.targetId,
      });
    }
  }
  return { hits, links };
}

/**
 * Memory context for the system prompt: the memories that relate to the
 * latest user message, each with the stored links recall followed from it.
 */
export async function buildMemoryContext(query: string, limit = 8) {
  const { hits, links } = await recallWithLinks(query, limit);
  if (hits.length === 0) return { hits, links, text: "" };
  const lines = hits.map((h) => {
    const rels = links
      .filter((l) => l.fromId === h.id || l.toId === h.id)
      .map((l) => (l.fromId === h.id ? `${l.relation} → ${l.to}` : `${l.from} ${l.relation} → this`));
    return `- **${h.label}** (${h.kind}, importance ${h.importance})${
      h.summary ? `: ${h.summary}` : ""
    }${rels.length ? `\n  links: ${rels.join("; ")}` : ""}`;
  });
  return { hits, links, text: lines.join("\n") };
}
