"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import ForceGraph2D, { type ForceGraphMethods, type LinkObject, type NodeObject } from "react-force-graph-2d";
import { KIND_STYLE } from "@/lib/client/kinds";
import type { MindEdge, MindNode } from "@/lib/mind/types";
import { HIGHLIGHT_MS, useMind } from "./mind-provider";

type GNode = NodeObject<{ id: string; data: MindNode; degree: number; r: number }>;
type GLink = LinkObject<{ id: string; data: MindNode; degree: number; r: number }, { id: string; data: MindEdge }>;

const linkEnd = (end: GLink["source"]) =>
  (typeof end === "object" ? end?.id : end) as string | undefined;

/** Deterministic small offset from an id, so new nodes spawn near a neighbour. */
function jitter(id: string, salt: number) {
  let h = salt;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return ((h % 1000) / 1000) * 30 - 15;
}

/**
 * Keeps force-graph node objects stable across refreshes (they carry the
 * simulated x/y), so the layout doesn't jump when the graph changes.
 */
class NodeCache {
  private map = new Map<string, GNode>();

  reconcile(graph: { nodes: MindNode[]; edges: MindEdge[] }) {
    const degree = new Map<string, number>();
    for (const e of graph.edges) {
      degree.set(e.sourceId, (degree.get(e.sourceId) ?? 0) + 1);
      degree.set(e.targetId, (degree.get(e.targetId) ?? 0) + 1);
    }
    const next = new Map<string, GNode>();
    for (const n of graph.nodes) {
      const d = degree.get(n.id) ?? 0;
      const r = 4 + n.importance * 1.5 + Math.min(d, 10) * 0.55;
      const node = this.map.get(n.id) ?? { id: n.id, data: n, degree: d, r };
      node.data = n;
      node.degree = d;
      node.r = r;
      next.set(n.id, node);
    }
    for (const e of graph.edges) {
      const a = next.get(e.sourceId);
      const b = next.get(e.targetId);
      if (!a || !b) continue;
      const [fresh, anchor] = a.x === undefined && b.x !== undefined ? [a, b] : b.x === undefined && a.x !== undefined ? [b, a] : [null, null];
      if (fresh && anchor) {
        fresh.x = (anchor.x ?? 0) + jitter(fresh.id, 1);
        fresh.y = (anchor.y ?? 0) + jitter(fresh.id, 2);
      }
    }
    this.map = next;
    const links: GLink[] = graph.edges
      .filter((e) => next.has(e.sourceId) && next.has(e.targetId))
      .map((e) => ({ id: e.id, data: e, source: e.sourceId, target: e.targetId }));
    return { nodes: [...next.values()], links };
  }

  get(id: string) {
    return this.map.get(id);
  }
}

/** Zoom to fit, but never so close that a tiny graph looks blown up. */
function fitView(g: ForceGraphMethods<GNode, GLink> | undefined, width: number, height: number) {
  if (!g) return;
  const bb = g.getGraphBbox();
  if (!bb) return;
  const pad = 90;
  const w = bb.x[1] - bb.x[0];
  const h = bb.y[1] - bb.y[0];
  const k = Math.min((width - pad * 2) / Math.max(w, 1), (height - pad * 2) / Math.max(h, 1), 2.2);
  g.centerAt((bb.x[0] + bb.x[1]) / 2, (bb.y[0] + bb.y[1]) / 2, 600);
  g.zoom(Math.max(k, 0.25), 600);
}

function hexToRgba(hex: string, a: number) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

export default function MindCanvas({
  width,
  height,
  query,
  fitNonce,
}: {
  width: number;
  height: number;
  query: string;
  fitNonce: number;
}) {
  const { graph, selectedId, select, highlights, focusRequest } = useMind();
  const fg = useRef<ForceGraphMethods<GNode, GLink> | undefined>(undefined);
  const [cache] = useState(() => new NodeCache());
  // Canvas can't resolve CSS variables, so read the real font stack once.
  const [fontFamily] = useState(() =>
    typeof document === "undefined" ? "system-ui, sans-serif" : getComputedStyle(document.body).fontFamily,
  );
  const [hoverId, setHoverId] = useState<string | null>(null);
  const didFit = useRef(false);

  const data = useMemo(() => cache.reconcile(graph), [cache, graph]);

  const neighbors = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const e of graph.edges) {
      if (!map.has(e.sourceId)) map.set(e.sourceId, new Set());
      if (!map.has(e.targetId)) map.set(e.targetId, new Set());
      map.get(e.sourceId)!.add(e.targetId);
      map.get(e.targetId)!.add(e.sourceId);
    }
    return map;
  }, [graph.edges]);

  const q = query.trim().toLowerCase();
  const matches = useMemo(() => {
    if (!q) return null;
    return new Set(
      graph.nodes
        .filter(
          (n) =>
            n.label.toLowerCase().includes(q) ||
            n.tags.some((t) => t.includes(q)) ||
            n.summary.toLowerCase().includes(q),
        )
        .map((n) => n.id),
    );
  }, [graph.nodes, q]);

  // Physics tuning.
  useEffect(() => {
    const g = fg.current;
    if (!g) return;
    (g.d3Force("charge") as unknown as { strength: (n: number) => void } | undefined)?.strength(-260);
    (g.d3Force("link") as unknown as { distance: (n: number) => void } | undefined)?.distance(95);
  }, []);

  useEffect(() => {
    if (!focusRequest) return;
    const node = cache.get(focusRequest.id);
    if (node?.x !== undefined && node.y !== undefined) {
      const k = 2.2;
      // Shift right so the node sits left of the inspector panel (~20rem wide).
      const offset = width > 640 ? 160 / k : 0;
      fg.current?.centerAt(node.x + offset, node.y, 700);
      fg.current?.zoom(k, 700);
    }
    // Only when a focus is requested, not on resize.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequest, cache]);

  useEffect(() => {
    if (fitNonce) fitView(fg.current, width, height);
    // Only refit when asked, not on every resize.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitNonce]);

  const focusSet = useMemo(() => {
    const id = hoverId ?? selectedId;
    if (!id) return null;
    return new Set([id, ...(neighbors.get(id) ?? [])]);
  }, [hoverId, selectedId, neighbors]);

  const animating = highlights.size > 0;

  return (
    <ForceGraph2D<{ id: string; data: MindNode; degree: number; r: number }, { id: string; data: MindEdge }>
      ref={fg}
      width={width}
      height={height}
      graphData={data}
      backgroundColor="rgba(0,0,0,0)"
      autoPauseRedraw={!animating}
      cooldownTicks={180}
      d3VelocityDecay={0.28}
      minZoom={0.2}
      maxZoom={8}
      onEngineStop={() => {
        if (!didFit.current && data.nodes.length > 0) {
          didFit.current = true;
          fitView(fg.current, width, height);
        }
      }}
      nodeRelSize={1}
      nodeVal={(n) => n.r * n.r}
      onNodeHover={(n) => setHoverId(n ? (n.id as string) : null)}
      onNodeClick={(n) => select(n.id as string)}
      onBackgroundClick={() => select(null)}
      nodeCanvasObject={(n, ctx, scale) => {
        const node = n.data;
        const x = n.x ?? 0;
        const y = n.y ?? 0;
        const color = KIND_STYLE[node.kind]?.color ?? "#8b7cff";
        const hl = highlights.get(node.id);
        const age = hl ? (Date.now() - hl.at) / HIGHLIGHT_MS : 1;
        const isSelected = node.id === selectedId;
        const dimmed =
          (focusSet && !focusSet.has(node.id)) || (matches && !matches.has(node.id));

        ctx.globalAlpha = dimmed ? 0.18 : 1;

        // Glow for recently changed / recalled nodes.
        if (hl && age < 1) {
          const pulse = 0.5 + 0.5 * Math.sin(Date.now() / 180);
          const glowR = n.r * (2.2 + pulse * 0.8);
          const g = ctx.createRadialGradient(x, y, n.r * 0.6, x, y, glowR);
          const tint = hl.reason === "changed" ? color : "#ffffff";
          g.addColorStop(0, hexToRgba(tint, 0.55 * (1 - age)));
          g.addColorStop(1, hexToRgba(tint, 0));
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(x, y, glowR, 0, Math.PI * 2);
          ctx.fill();
        }

        // Body: soft gradient sphere.
        const body = ctx.createRadialGradient(x - n.r * 0.35, y - n.r * 0.35, n.r * 0.1, x, y, n.r);
        body.addColorStop(0, "#ffffff");
        body.addColorStop(0.25, color);
        body.addColorStop(1, hexToRgba(color, 0.75));
        ctx.fillStyle = body;
        ctx.beginPath();
        ctx.arc(x, y, n.r, 0, Math.PI * 2);
        ctx.fill();

        if (node.pinned) {
          ctx.strokeStyle = "rgba(255,255,255,0.65)";
          ctx.lineWidth = 1 / scale;
          ctx.setLineDash([2 / scale, 2 / scale]);
          ctx.beginPath();
          ctx.arc(x, y, n.r + 2.5, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        if (isSelected) {
          ctx.strokeStyle = "#ffffff";
          ctx.lineWidth = 2 / scale;
          ctx.beginPath();
          ctx.arc(x, y, n.r + 4 / scale + 1, 0, Math.PI * 2);
          ctx.stroke();
        }

        // Labels: always for important / focused nodes, otherwise when zoomed in.
        const showLabel =
          scale > 1.3 ||
          node.importance >= 4 ||
          isSelected ||
          node.id === hoverId ||
          (hl && age < 1) ||
          (matches?.has(node.id) ?? false) ||
          (focusSet?.has(node.id) ?? false);
        if (showLabel && !dimmed) {
          const fontSize = 11 / scale;
          ctx.font = `${isSelected ? 600 : 500} ${fontSize}px ${fontFamily}`;
          ctx.textAlign = "center";
          ctx.textBaseline = "top";
          const text = node.label.length > 28 ? `${node.label.slice(0, 27)}…` : node.label;
          const ty = y + n.r + 3 / scale + 1;
          ctx.lineWidth = 3 / scale;
          ctx.strokeStyle = "rgba(7,8,12,0.85)";
          ctx.strokeText(text, x, ty);
          ctx.fillStyle = isSelected ? "#ffffff" : "rgba(227,230,242,0.92)";
          ctx.fillText(text, x, ty);
        }
        ctx.globalAlpha = 1;
      }}
      nodePointerAreaPaint={(n, color, ctx) => {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(n.x ?? 0, n.y ?? 0, n.r + 3, 0, Math.PI * 2);
        ctx.fill();
      }}
      linkLabel={(l) => l.data.relation.replace(/_/g, " ")}
      linkColor={(l) => {
        const s = linkEnd(l.source);
        const t = linkEnd(l.target);
        if (focusSet) {
          const id = hoverId ?? selectedId;
          return s === id || t === id ? "rgba(185,191,214,0.75)" : "rgba(255,255,255,0.04)";
        }
        if (matches) return matches.has(s!) && matches.has(t!) ? "rgba(185,191,214,0.5)" : "rgba(255,255,255,0.04)";
        return "rgba(185,191,214,0.18)";
      }}
      linkWidth={(l) => {
        const id = hoverId ?? selectedId;
        return id && (linkEnd(l.source) === id || linkEnd(l.target) === id) ? 1.6 : 0.8;
      }}
      linkCurvature={0.12}
      linkDirectionalArrowLength={3.2}
      linkDirectionalArrowRelPos={0.92}
      linkDirectionalParticles={(l) => {
        const s = highlights.get(linkEnd(l.source)!);
        const t = highlights.get(linkEnd(l.target)!);
        return s?.reason === "changed" || t?.reason === "changed" ? 3 : 0;
      }}
      linkDirectionalParticleWidth={2.2}
      linkDirectionalParticleSpeed={0.008}
      linkDirectionalParticleColor={() => "#c8c0ff"}
    />
  );
}
