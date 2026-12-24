import "server-only";
import { tool } from "ai";
import { z } from "zod";
import { getStore } from "@/lib/mind/store";
import {
  link,
  patchNode,
  recallWithLinks,
  resolveNode,
  upsertNode,
  type NodeChange,
} from "@/lib/mind/service";
import { NODE_KINDS, labelSchema, relationSchema } from "@/lib/mind/types";

const nodeSpec = z.object({
  label: labelSchema,
  summary: z
    .string()
    .max(4000)
    .optional()
    .describe("Self-contained description. When updating, write the full new summary."),
  kind: z.enum(NODE_KINDS).optional(),
  tags: z.array(z.string()).max(12).optional(),
  importance: z
    .number()
    .int()
    .min(1)
    .max(5)
    .optional()
    .describe("1 = trivia, 3 = normal, 5 = core fact about the user"),
});

const linkSpec = z.object({
  from: labelSchema.describe("Label of the source node"),
  relation: relationSchema,
  to: labelSchema.describe("Label of the target node"),
});

/** Tool names whose results change the mindmap; the UI refreshes on these. */
export const MIND_WRITE_TOOLS = ["remember", "updateMemory", "forget", "unlink"] as const;

export function createMindTools() {
  return {
    recall: tool({
      description:
        "Search your mindmap memory (semantic + keyword) and follow each match's stored links one step. Returns only memories that really relate to the query (possibly none). Use it whenever past knowledge about the user, their projects or earlier conversations could help, beyond the memories already shown in your instructions.",
      inputSchema: z.object({
        query: z.string().min(1).describe("What you are trying to remember"),
        limit: z.number().int().min(1).max(20).default(8),
      }),
      execute: async ({ query, limit }) => {
        const { hits, links } = await recallWithLinks(query, limit);
        return {
          memories: hits.map((h) => ({
            id: h.id,
            label: h.label,
            kind: h.kind,
            summary: h.summary,
            tags: h.tags,
            importance: h.importance,
          })),
          links: links.map((l) => ({ id: l.id, from: l.from, relation: l.relation, to: l.to })),
        };
      },
    }),

    explore: tool({
      description:
        "Walk the mindmap outward from one node to see how it connects to everything else.",
      inputSchema: z.object({
        label: labelSchema,
        depth: z.number().int().min(1).max(3).default(1),
      }),
      execute: async ({ label, depth }) => {
        const node = await resolveNode(label);
        if (!node) return { error: `No node called "${label}". Try recall first.` };
        const db = await getStore();
        const g = await db.getNeighborhood(node.id, depth);
        const labelOf = new Map(g.nodes.map((n) => [n.id, n.label]));
        return {
          center: { id: node.id, label: node.label, summary: node.summary },
          nodes: g.nodes.map((n) => ({ id: n.id, label: n.label, kind: n.kind, summary: n.summary })),
          links: g.edges.map((e) => ({
            id: e.id,
            from: labelOf.get(e.sourceId),
            relation: e.relation,
            to: labelOf.get(e.targetId),
          })),
        };
      },
    }),

    remember: tool({
      description:
        "Write to your mindmap. Adds nodes (or merges into existing ones with the same label) and links between them. Batch everything you learned in one call. Links may reference nodes created in the same call or already in memory; unknown labels are created as concepts.",
      inputSchema: z.object({
        nodes: z.array(nodeSpec).max(20).default([]),
        links: z.array(linkSpec).max(40).default([]),
      }),
      execute: async ({ nodes, links }) => {
        const changes = new Map<string, NodeChange>();
        const byLabel = new Map<string, { id: string; label: string }>();
        const errors: string[] = [];

        for (const spec of nodes) {
          try {
            const { node, change } = await upsertNode({
              label: spec.label,
              summary: spec.summary ?? "",
              kind: spec.kind ?? "concept",
              tags: spec.tags ?? [],
              importance: spec.importance ?? 3,
            });
            changes.set(node.id, change);
            byLabel.set(node.label.toLowerCase(), node);
          } catch (err) {
            errors.push(`${spec.label}: ${(err as Error).message}`);
          }
        }

        const resolve = async (label: string) => {
          const key = label.trim().toLowerCase();
          const known = byLabel.get(key);
          if (known) return known;
          const existing = await resolveNode(label);
          if (existing) {
            byLabel.set(key, existing);
            return existing;
          }
          const { node, change } = await upsertNode({ label, kind: "concept" });
          changes.set(node.id, change);
          byLabel.set(key, node);
          return node;
        };

        const linked: Array<{ id: string; from: string; relation: string; to: string }> = [];
        for (const l of links) {
          try {
            const a = await resolve(l.from);
            const b = await resolve(l.to);
            if (a.id === b.id) continue;
            const edge = await link(a.id, b.id, l.relation);
            linked.push({ id: edge.id, from: a.label, relation: edge.relation, to: b.label });
          } catch (err) {
            errors.push(`${l.from} → ${l.to}: ${(err as Error).message}`);
          }
        }

        return {
          nodes: [...changes.values()],
          links: linked,
          ...(errors.length ? { errors } : {}),
        };
      },
    }),

    updateMemory: tool({
      description:
        "Correct or rename an existing node. Use when the user corrects you or a fact changes.",
      inputSchema: z.object({
        label: labelSchema.describe("Current label of the node"),
        newLabel: labelSchema.optional(),
        summary: z.string().max(4000).optional(),
        kind: z.enum(NODE_KINDS).optional(),
        tags: z.array(z.string()).max(12).optional(),
        importance: z.number().int().min(1).max(5).optional(),
      }),
      execute: async ({ label, newLabel, ...rest }) => {
        const node = await resolveNode(label);
        if (!node) return { error: `No node called "${label}".` };
        const updated = await patchNode(node.id, {
          ...rest,
          ...(newLabel ? { label: newLabel } : {}),
          ...(rest.tags ? { tags: rest.tags.map((t) => t.trim().toLowerCase()).filter(Boolean) } : {}),
        });
        return { nodes: [{ id: updated.id, label: updated.label, status: "updated" as const }] };
      },
    }),

    forget: tool({
      description:
        "Delete a node and its links. Only when the user asks you to forget something or it is clearly wrong and unfixable.",
      inputSchema: z.object({ label: labelSchema }),
      execute: async ({ label }) => {
        const node = await resolveNode(label);
        if (!node) return { error: `No node called "${label}".` };
        const db = await getStore();
        await db.deleteNode(node.id);
        return { forgotten: { id: node.id, label: node.label } };
      },
    }),

    unlink: tool({
      description: "Remove links between two nodes (optionally only one relation).",
      inputSchema: z.object({
        from: labelSchema,
        to: labelSchema,
        relation: relationSchema.optional(),
      }),
      execute: async ({ from, to, relation }) => {
        const [a, b] = await Promise.all([resolveNode(from), resolveNode(to)]);
        if (!a || !b) return { error: "One of those nodes doesn't exist." };
        const db = await getStore();
        const g = await db.getNeighborhood(a.id, 1);
        const doomed = g.edges.filter(
          (e) =>
            ((e.sourceId === a.id && e.targetId === b.id) ||
              (e.sourceId === b.id && e.targetId === a.id)) &&
            (!relation || e.relation === relation),
        );
        await Promise.all(doomed.map((e) => db.deleteEdge(e.id)));
        return { removed: doomed.length, nodes: [a, b].map((n) => ({ id: n.id, label: n.label, status: "updated" as const })) };
      },
    }),
  };
}

/**
 * Web search is on by default. Without a key it uses Tavily's free keyless
 * access (rate-limited, no account); a TAVILY_API_KEY (free plan: 1,000
 * searches a month, no card) raises the limit. WEB_SEARCH=off turns it off.
 */
export const isWebSearchEnabled = () => process.env.WEB_SEARCH !== "off";
export const webSearchMode = () => (!isWebSearchEnabled() ? "off" : process.env.TAVILY_API_KEY ? "key" : "keyless");

/**
 * Live web search through Tavily. Always defined (so message types are
 * stable) but only offered to the model when web search is enabled.
 */
export function createWebTools() {
  return {
    webSearch: tool({
      description:
        "Search the web for current information. Cite the URLs you use in your answer.",
      inputSchema: z.object({
        query: z.string().min(2),
        maxResults: z.number().int().min(1).max(8).default(5),
      }),
      execute: async ({ query, maxResults }, { abortSignal }) => {
        const key = process.env.TAVILY_API_KEY;
        const res = await fetch("https://api.tavily.com/search", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(key ? { authorization: `Bearer ${key}` } : { "x-tavily-access-mode": "keyless" }),
          },
          body: JSON.stringify({ query, max_results: maxResults, include_answer: true }),
          signal: abortSignal,
        });
        if (res.status === 429) return { error: "Web search is busy right now (free limit reached). Try again in a little while." };
        if (!res.ok) return { error: `Search failed (${res.status})` };
        const data = (await res.json()) as {
          answer?: string;
          results?: Array<{ title: string; url: string; content: string }>;
        };
        return {
          answer: data.answer,
          results: (data.results ?? []).map((r) => ({
            title: r.title,
            url: r.url,
            snippet: r.content.slice(0, 500),
          })),
        };
      },
    }),
  };
}

export type MindTools = ReturnType<typeof createMindTools> & ReturnType<typeof createWebTools>;
