"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ForceGraph3D, { type ForceGraphMethods, type LinkObject, type NodeObject } from "react-force-graph-3d";
import * as THREE from "three";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { CSS2DObject, CSS2DRenderer } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import type { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { forceRadial, forceX, forceY, forceZ } from "d3-force-3d";
import { KIND_STYLE } from "@/lib/client/kinds";
import type { MindEdge, MindNode } from "@/lib/mind/types";
import { HIGHLIGHT_MS, useMind } from "./mind-provider";
import {
  createAmbient,
  createLinkBundle,
  createNodeVisual,
  seeded,
  type Ambient,
  type LinkBundle,
  type NodeVisual,
} from "./mind3d/visuals";
import {
  HALF_HEIGHT_PER_SPACING,
  createTowerAmbient,
  createTowerNode,
  layerColor,
  layerSpacing,
  type TowerAmbient,
  type TowerNodeVisual,
} from "./mind3d/tower";

export type MapView = "tower" | "globe";

type NodeData = { id: string; data: MindNode; degree: number; r: number };
type LinkData = { id: string; data: MindEdge };
type GNode = NodeObject<NodeData>;
type GLink = LinkObject<NodeData, LinkData>;
type Graph = ForceGraphMethods<GNode, GLink>;

export const BACKGROUND = "#020306";

const linkEnd = (end: GLink["source"]) => (typeof end === "object" ? end?.id : end) as string | undefined;

/**
 * Keeps force-graph node objects stable across refreshes (they carry the
 * simulated x/y/z), so the layout doesn't jump when the graph changes.
 */
class NodeCache {
  private map = new Map<string, GNode>();
  private rank = new Map<string, number>();

  /** Position of a memory in the order it was made (0 = oldest). */
  order(id: string) {
    return this.rank.get(id) ?? 0;
  }

  reconcile(graph: { nodes: MindNode[]; edges: MindEdge[] }) {
    this.rank = new Map(
      [...graph.nodes].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map((n, i) => [n.id, i]),
    );
    const degree = new Map<string, number>();
    for (const e of graph.edges) {
      degree.set(e.sourceId, (degree.get(e.sourceId) ?? 0) + 1);
      degree.set(e.targetId, (degree.get(e.targetId) ?? 0) + 1);
    }
    const next = new Map<string, GNode>();
    for (const n of graph.nodes) {
      const d = degree.get(n.id) ?? 0;
      const r = 2.6 + n.importance * 0.9 + Math.min(d, 10) * 0.35;
      const node = this.map.get(n.id) ?? { id: n.id, data: n, degree: d, r };
      node.data = n;
      node.degree = d;
      node.r = r;
      next.set(n.id, node);
    }
    // New nodes start next to a neighbour that already has a position.
    for (const e of graph.edges) {
      const a = next.get(e.sourceId);
      const b = next.get(e.targetId);
      if (!a || !b) continue;
      const [fresh, anchor] =
        a.x === undefined && b.x !== undefined ? [a, b] : b.x === undefined && a.x !== undefined ? [b, a] : [null, null];
      if (fresh && anchor) {
        const rand = seeded(fresh.id);
        fresh.x = (anchor.x ?? 0) + (rand() - 0.5) * 30;
        fresh.y = (anchor.y ?? 0) + (rand() - 0.5) * 30;
        fresh.z = (anchor.z ?? 0) + (rand() - 0.5) * 30;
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

const kindColor = (n: MindNode) => new THREE.Color(KIND_STYLE[n.kind]?.color ?? "#8b7cff");

interface NodeEntry extends NodeVisual {
  tower: boolean;
  fillMaterial?: THREE.ShaderMaterial;
  label: HTMLDivElement;
  labelObj: CSS2DObject;
  id: string;
  /** Hidden because it would overlap a more important label. */
  crowded: boolean;
  labelW: number;
}

/** Rough on-screen size of a label (small caps, wide tracking). */
const labelBox = (text: string, light: boolean) => ({ w: text.length * (light ? 6.9 : 7.9) + 6, h: light ? 12 : 13 });

/** Changes whenever something that is baked into a node's or link's look changes. */
function visualSignature(graph: { nodes: MindNode[]; edges: MindEdge[] }) {
  return [
    graph.nodes.map((n) => `${n.id}:${n.kind}:${n.importance}:${n.pinned ? 1 : 0}:${n.label}`).join("|"),
    graph.edges.map((e) => `${e.id}:${e.weight}`).join("|"),
  ].join("#");
}

export default function MindCanvas({
  width,
  height,
  query,
  fitNonce,
  view,
  visible = null,
  selectedEdgeId = null,
  onSelectEdge,
}: {
  width: number;
  height: number;
  query: string;
  fitNonce: number;
  view: MapView;
  /** Playback: only these memories and links are shown (null = everything, live). */
  visible?: { nodes: Set<string>; edges: Set<string> } | null;
  selectedEdgeId?: string | null;
  onSelectEdge?: (id: string | null) => void;
}) {
  const tower = view === "tower";
  const { graph: fullGraph, selectedId, select, highlights, focusRequest } = useMind();
  const graph = useMemo(
    () =>
      visible
        ? {
            nodes: fullGraph.nodes.filter((n) => visible.nodes.has(n.id)),
            edges: fullGraph.edges.filter(
              (e) => visible.edges.has(e.id) && visible.nodes.has(e.sourceId) && visible.nodes.has(e.targetId),
            ),
          }
        : fullGraph,
    [fullGraph, visible],
  );
  const fg = useRef<Graph | undefined>(undefined);
  const [cache] = useState(() => new NodeCache());
  const [light] = useState(
    () => typeof window !== "undefined" && (window.matchMedia("(pointer: coarse)").matches || window.innerWidth < 768),
  );
  const [labelRenderer] = useState(() => {
    const r = new CSS2DRenderer();
    r.domElement.style.pointerEvents = "none";
    r.domElement.style.zIndex = "0";
    return r;
  });
  const [hoverId, setHoverId] = useState<string | null>(null);
  // Settle the first layout off-screen; later changes animate in.
  const [warmup, setWarmup] = useState(40);

  const nodes = useRef(new Map<string, NodeEntry>());
  const links = useRef(new Map<string, LinkBundle>());
  const linkLabels = useRef(new Map<string, { el: HTMLDivElement; obj: CSS2DObject }>());
  // When each memory and link appeared, so they grow in instead of popping.
  const born = useRef(new Map<string, number>());
  const firstBuild = useRef(true);
  const ambient = useRef<Ambient | null>(null);
  const towerAmbient = useRef<TowerAmbient | null>(null);
  const didFit = useRef(false);
  /** When the person last moved the camera themselves. */
  const lastTouch = useRef(0);

  const data = useMemo(() => cache.reconcile(graph), [cache, graph]);
  const signature = useMemo(() => visualSignature(graph), [graph]);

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

  const focusId = hoverId ?? selectedId;
  const selectedEdge = useMemo(
    () => (selectedEdgeId ? graph.edges.find((e) => e.id === selectedEdgeId) ?? null : null),
    [graph.edges, selectedEdgeId],
  );
  const focusSet = useMemo(() => {
    if (selectedEdge && !hoverId) return new Set([selectedEdge.sourceId, selectedEdge.targetId]);
    if (!focusId) return null;
    return new Set([focusId, ...(neighbors.get(focusId) ?? [])]);
  }, [focusId, neighbors, selectedEdge, hoverId]);

  // Everything the animation loop reads, kept current without re-creating objects.
  const sizeRef = useRef({ width, height });
  useEffect(() => {
    sizeRef.current = { width, height };
  }, [width, height]);
  const live = useRef({
    selectedId,
    hoverId,
    focusId,
    focusSet,
    matches,
    highlights,
    count: graph.nodes.length,
    edgeId: selectedEdgeId,
  });
  useEffect(() => {
    live.current = {
      selectedId,
      hoverId,
      focusId,
      focusSet,
      matches,
      highlights,
      count: graph.nodes.length,
      edgeId: selectedEdgeId,
    };
  });

  // ---- Scene set-up: bloom, ambient globe, forces, controls ---------------
  useEffect(() => {
    const g = fg.current;
    if (!g) return;
    const scene = g.scene();
    scene.background = new THREE.Color(BACKGROUND);
    const amb = tower ? null : createAmbient(light);
    const tamb = tower ? createTowerAmbient(light) : null;
    const ambientGroup = (amb ?? tamb)!.group;
    scene.add(ambientGroup);
    ambient.current = amb;
    towerAmbient.current = tamb;

    // The tower is meant to look drawn, not neon: much less bloom.
    const bloom = tower
      ? new UnrealBloomPass(new THREE.Vector2(256, 256), 0.28, 0.2, 0.6)
      : new UnrealBloomPass(new THREE.Vector2(256, 256), light ? 0.7 : 0.8, 0.35, 0.18);
    const composer = g.postProcessingComposer();
    // Post-processing renders into textures, which skip the canvas's own
    // antialiasing; multisample them so lines and wireframes stay smooth.
    composer.renderTarget1.samples = 4;
    composer.renderTarget2.samples = 4;
    composer.addPass(bloom);

    const controls = g.controls() as OrbitControls;
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.rotateSpeed = 0.55;
    controls.zoomSpeed = 0.9;
    controls.autoRotate = true;
    controls.autoRotateSpeed = tower ? 0.32 : 0.5;
    controls.minDistance = 20;
    controls.maxDistance = 1600;
    let resume: ReturnType<typeof setTimeout> | undefined;
    const onStart = () => {
      lastTouch.current = performance.now();
      controls.autoRotate = false;
      clearTimeout(resume);
    };
    const onEnd = () => {
      clearTimeout(resume);
      resume = setTimeout(() => {
        if (!live.current.selectedId) controls.autoRotate = true;
      }, 7000);
    };
    controls.addEventListener("start", onStart);
    controls.addEventListener("end", onEnd);

    (g.d3Force("charge") as unknown as { strength: (n: number) => void } | undefined)?.strength(tower ? -140 : -180);
    // Weak springs, so the radial force wins and nodes spread over the globe.
    const linkForce = g.d3Force("link") as unknown as
      | { distance: (n: number) => typeof linkForce; strength: (n: number) => typeof linkForce }
      | undefined;
    linkForce?.distance(tower ? 60 : 70);
    linkForce?.strength(tower ? 0.06 : 0.12);

    return () => {
      clearTimeout(resume);
      controls.removeEventListener("start", onStart);
      controls.removeEventListener("end", onEnd);
      composer.removePass(bloom);
      bloom.dispose();
      scene.remove(ambientGroup);
    };
  }, [light, tower]);

  // Bloom works at a lower resolution than the screen: softer and cheaper.
  useEffect(() => {
    const g = fg.current;
    if (!g) return;
    const scale = light ? 0.45 : 0.6;
    for (const pass of g.postProcessingComposer().passes) {
      if (pass instanceof UnrealBloomPass) pass.resolution.set(width * scale, height * scale);
    }
  }, [width, height, light]);

  // Nodes sit on a sphere that grows with the map, like a globe.
  // Tower: memories hang in layers by importance, inside a narrow column.
  // Sized for the whole map, so playback grows it in place.
  const spacing = layerSpacing(fullGraph.nodes.length);
  useEffect(() => {
    const g = fg.current;
    if (!g) return;
    if (tower) {
      g.d3Force("y", forceY<GNode>((n) => (n.data.importance - 3) * spacing).strength(0.55) as never);
      g.d3Force("x", forceX<GNode>(0).strength(0.1) as never);
      g.d3Force("z", forceZ<GNode>(0).strength(0.1) as never);
      return;
    }
    const radius = 34 + 20 * Math.sqrt(Math.max(1, fullGraph.nodes.length));
    g.d3Force("radial", forceRadial<GNode>(radius).strength(0.6) as never);
  }, [fullGraph.nodes.length, tower, spacing]);

  // ---- Animation loop ------------------------------------------------------
  useEffect(() => {
    let raf = 0;
    const clock = new THREE.Clock();
    const camPos = new THREE.Vector3();
    const tmp = new THREE.Vector3();
    // If the device struggles, drop to 1x pixels: smooth beats sharp.
    let frames = 0;
    let since = performance.now();
    let downgraded = false;
    let labelFrame = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const t = clock.getElapsedTime();
      if (!downgraded) {
        frames++;
        const elapsed = performance.now() - since;
        if (elapsed > 2500) {
          const fps = (frames * 1000) / elapsed;
          const renderer = fg.current?.renderer();
          // Only a device that really struggles gives up a little sharpness.
          if (fps < 28 && renderer && renderer.getPixelRatio() > 1.5) {
            renderer.setPixelRatio(1.5);
            fg.current?.postProcessingComposer().setPixelRatio(1.5);
            downgraded = true;
          }
          frames = 0;
          since = performance.now();
          if (t > 12) downgraded = true;
        }
      }
      const now = Date.now();
      const { selectedId: sel, focusId: fid, focusSet: fs, matches: m, highlights: hls, count, edgeId } = live.current;
      const camera = fg.current?.camera();
      if (camera) camPos.copy(camera.position);
      ambient.current?.tick(t);
      towerAmbient.current?.tick(t);
      const nowMs = performance.now();
      const growOf = (id: string, ms: number) => {
        const b = born.current.get(id);
        return b === undefined ? 1 : THREE.MathUtils.clamp((nowMs - b) / ms, 0, 1);
      };

      for (const entry of nodes.current.values()) {
        const hl = hls.get(entry.id);
        const age = hl ? (now - hl.at) / HIGHLIGHT_MS : 1;
        const active = hl && age < 1 ? 1 - age : 0;
        const dimmed = (fs && !fs.has(entry.id)) || (m && !m.has(entry.id));
        const isSel = entry.id === sel;
        const alpha = dimmed ? 0.14 : 1;
        const pulse = active ? 0.5 + 0.5 * Math.sin(t * 7) : 0;

        // Grow in: a quick overshoot, like a bubble forming.
        const g = growOf(entry.id, 750);
        const c1 = 1.70158;
        const ease = g >= 1 ? 1 : 1 + (c1 + 1) * Math.pow(g - 1, 3) + c1 * Math.pow(g - 1, 2);
        entry.group.scale.setScalar(Math.max(0.001, ease));
        if (entry.tower) {
          if (entry.fillMaterial) entry.fillMaterial.uniforms.uOpacity.value = alpha * (0.8 + active * 0.6 + (isSel ? 0.4 : 0));
          (entry.core.material as THREE.SpriteMaterial).opacity = alpha * (0.16 + active * 0.6);
          entry.core.scale.setScalar(entry.radius * (2 + active * (1.6 + pulse * 1.2) + (isSel ? 0.6 : 0)));
          (entry.hot.material as THREE.SpriteMaterial).opacity = alpha * (0.25 + active * 0.6);
          entry.shellMaterial.opacity = alpha * (0.5 + active * 0.4 + (isSel ? 0.3 : 0));
        } else {
          (entry.core.material as THREE.SpriteMaterial).opacity = alpha * (0.55 + active * 0.45);
          entry.core.scale.setScalar(entry.radius * (2.6 + active * (1.6 + pulse * 1.4) + (isSel ? 0.8 : 0)));
          (entry.hot.material as THREE.SpriteMaterial).opacity = alpha * (0.6 + active * 0.4);
          entry.shellMaterial.opacity = alpha * (0.22 + active * 0.35 + (isSel ? 0.25 : 0));
        }
        entry.shell.rotation.y = t * 0.15 + entry.radius;
        entry.shell.rotation.x = t * 0.07;
        entry.spikeMaterial.uniforms.uTime.value = t;
        entry.spikeMaterial.uniforms.uOpacity.value = alpha * (dimmed ? 0.15 : 0.32);
        entry.spikeMaterial.uniforms.uFlow.value = active * 0.9;
        entry.spikes.rotation.y = -t * 0.04;
        const ring = entry.ring.material as THREE.SpriteMaterial;
        ring.opacity += ((isSel ? 0.95 : 0) - ring.opacity) * 0.15;
        ring.rotation = t * 0.4;
        if (entry.pin) (entry.pin.material as THREE.SpriteMaterial).opacity = alpha * 0.55;

        // Labels: few memories → all labelled; otherwise the important / active ones.
        const showLabel =
          !dimmed &&
          (count <= 14 ||
            entry.id === fid ||
            isSel ||
            active > 0 ||
            (m?.has(entry.id) ?? false) ||
            (fs?.has(entry.id) ?? false) ||
            entry.radius > 6.5);
        // Fade labels with distance so the far side of the globe stays calm.
        entry.group.getWorldPosition(tmp);
        const dist = tmp.distanceTo(camPos);
        const depth = THREE.MathUtils.clamp(1.35 - dist / 1100, 0.45, 1);
        const emphasis = isSel || entry.id === fid || active > 0;
        const opacity = showLabel && (emphasis || !entry.crowded) && g > 0.6 ? (emphasis ? 1 : depth) : 0;
        const style = entry.label.style;
        const next = opacity.toFixed(2);
        if (style.opacity !== next) style.opacity = next;
        if ((entry.label.dataset.on === "1") !== emphasis) entry.label.dataset.on = emphasis ? "1" : "0";
      }

      // Every few frames, hide labels that would sit on top of a more
      // important one, so the map never shows a pile of overlapping words.
      if (camera && ++labelFrame % 4 === 0) {
        const w = sizeRef.current.width;
        const h = sizeRef.current.height;
        const placed: { x: number; y: number; w: number; h: number }[] = [];
        const ranked = [...nodes.current.values()]
          .map((entry) => {
            const hl = hls.get(entry.id);
            const hot = entry.id === sel || entry.id === fid || (hl && now - hl.at < HIGHLIGHT_MS);
            entry.labelObj.getWorldPosition(tmp);
            const dist = tmp.distanceTo(camPos);
            tmp.project(camera);
            return { entry, hot, sx: (tmp.x * 0.5 + 0.5) * w, sy: (-tmp.y * 0.5 + 0.5) * h, behind: tmp.z > 1, dist };
          })
          .sort((a, b) => Number(b.hot) - Number(a.hot) || b.entry.radius - a.entry.radius || a.dist - b.dist);
        for (const r of ranked) {
          // Measure each label once; fall back to an estimate before layout.
          if (!r.entry.labelW) r.entry.labelW = r.entry.label.offsetWidth;
          const est = labelBox(r.entry.label.textContent ?? "", light);
          const box = { w: r.entry.labelW || est.w, h: est.h };
          const c = r.entry.labelObj.center;
          const rect = { x: r.sx - box.w * c.x, y: r.sy - box.h * (1 - c.y), w: box.w, h: box.h };
          const clash = placed.some(
            (p) => rect.x < p.x + p.w + 4 && rect.x + rect.w + 4 > p.x && rect.y < p.y + p.h + 2 && rect.y + rect.h + 2 > p.y,
          );
          r.entry.crowded = !r.hot && (clash || r.behind);
          if (!r.entry.crowded && !r.behind) placed.push(rect);
        }
      }

      for (const bundle of links.current.values()) {
        const edge = bundle.object.userData as { source: string; target: string };
        const touches = fid ? edge.source === fid || edge.target === fid : false;
        const inMatch = m ? m.has(edge.source) && m.has(edge.target) : true;
        const hs = hls.get(edge.source);
        const ht = hls.get(edge.target);
        const activeS = hs ? Math.max(0, 1 - (now - hs.at) / HIGHLIGHT_MS) : 0;
        const activeT = ht ? Math.max(0, 1 - (now - ht.at) / HIGHLIGHT_MS) : 0;
        const u = bundle.material.uniforms;
        u.uTime.value = t;
        const id = bundle.object.userData.id as string;
        const isEdge = id === edgeId;
        const lit = touches || isEdge;
        const base = fs ? (lit ? 0.42 : 0.025) : inMatch ? 0.16 : 0.025;
        u.uOpacity.value += (base - u.uOpacity.value) * 0.12;
        u.uFlow.value = Math.max(activeS, activeT) * 0.85 + (lit ? 0.25 : 0);
        // A new link draws itself from one memory to the other.
        const grow = growOf(id, 1100);
        u.uGrow.value = grow;
        bundle.tick(t, grow);
        const beadTarget = (fs ? (lit ? 1 : 0.08) : inMatch ? 0.75 : 0.1) * (grow > 0.02 ? 1 : 0);
        bundle.beadMaterial.opacity += (beadTarget - bundle.beadMaterial.opacity) * 0.12;
        // Say what the link means when it's the one tapped.
        const lbl = linkLabels.current.get(id);
        if (lbl) {
          const show = isEdge && grow >= 1;
          const next = show ? "1" : "0";
          if (lbl.el.style.opacity !== next) lbl.el.style.opacity = next;
          if (show) bundle.midpoint(lbl.obj.position);
        }
      }
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [light]);

  // ---- Object factories ----------------------------------------------------
  const nodeThreeObject = useCallback(
    (n: GNode) => {
      // A rebuilt node replaces its old label element.
      const previous = nodes.current.get(n.id);
      previous?.labelObj.removeFromParent();
      previous?.label.remove();
      const visual = tower
        ? createTowerNode(n.id, n.r * 1.25, n.data.importance, n.data.pinned, light)
        : createNodeVisual(n.id, n.r, kindColor(n.data), n.data.pinned, light);
      const label = document.createElement("div");
      label.className = "mind-label";
      label.textContent = n.data.label.length > 32 ? `${n.data.label.slice(0, 31)}…` : n.data.label;
      label.style.opacity = "0";
      const obj = new CSS2DObject(label);
      if (tower) {
        // Annotation to the right of the memory, like the reference's notes.
        obj.position.set(n.r * 1.5, 0, 0);
        obj.center.set(0, 0.5);
      } else {
        obj.position.set(0, -n.r * 2.3, 0);
        obj.center.set(0.5, 0);
      }
      visual.group.add(obj);
      const fillMaterial = tower ? (visual as TowerNodeVisual).fillMaterial : undefined;
      if (!born.current.has(n.id)) {
        // On first open everything grows in quickly, oldest first; later
        // memories grow in as they're made.
        const order = firstBuild.current ? cache.order(n.id) : 0;
        born.current.set(n.id, performance.now() + order * 90);
      }
      nodes.current.set(n.id, {
        ...visual,
        tower,
        fillMaterial,
        label,
        labelObj: obj,
        id: n.id,
        // Hidden until the overlap check has placed it (no flash of piled labels).
        crowded: nodes.current.get(n.id)?.crowded ?? true,
        labelW: 0,
      });
      return visual.group;
    },
    // Rebuild every node when anything baked into its look changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [light, signature, tower],
  );

  const linkThreeObject = useCallback(
    (l: GLink) => {
      const s = cache.get(linkEnd(l.source)!);
      const t = cache.get(linkEnd(l.target)!);
      const weight = l.data.weight ?? 1;
      const strands = tower
        ? Math.round(Math.min(26, (light ? 5 : 8) + weight * (light ? 2 : 3)))
        : Math.round(Math.min(64, (light ? 16 : 28) + weight * (light ? 6 : 10)));
      const color = (n: GNode | undefined) =>
        n ? (tower ? layerColor(n.data.importance) : kindColor(n.data)) : new THREE.Color("#8b7cff");
      const bundle = createLinkBundle(l.id, strands, color(s), color(t), tower ? "tower" : "globe");
      bundle.object.userData = { source: l.data.sourceId, target: l.data.targetId, id: l.id };
      if (!born.current.has(l.id)) {
        // Draw after both memories have appeared.
        const start = Math.max(born.current.get(l.data.sourceId) ?? 0, born.current.get(l.data.targetId) ?? 0);
        born.current.set(l.id, Math.max(performance.now(), start) + 350);
      }
      const oldLabel = linkLabels.current.get(l.id);
      oldLabel?.obj.removeFromParent();
      oldLabel?.el.remove();
      const el = document.createElement("div");
      el.className = "mind-link-label";
      el.textContent = l.data.relation.replace(/_/g, " ");
      el.style.opacity = "0";
      const labelObj = new CSS2DObject(el);
      bundle.object.add(labelObj);
      linkLabels.current.set(l.id, { el, obj: labelObj });
      links.current.set(l.id, bundle);
      return bundle.object;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [light, signature, cache, tower],
  );

  // Drop entries for objects that were replaced or removed.
  useEffect(() => {
    const ids = new Set(graph.nodes.map((n) => n.id));
    for (const [id, entry] of nodes.current) {
      if (!ids.has(id)) {
        // Detach the label object too, or the label renderer puts it back.
        entry.labelObj.removeFromParent();
        entry.label.remove();
        nodes.current.delete(id);
      }
    }
    // Sweep any label element that no longer belongs to a shown memory.
    const current = new Set([...nodes.current.values()].map((e) => e.label));
    for (const el of labelRenderer.domElement.querySelectorAll<HTMLDivElement>(".mind-label")) {
      if (!current.has(el)) el.remove();
    }
    const edgeIds = new Set(graph.edges.map((e) => e.id));
    for (const [id] of links.current) if (!edgeIds.has(id)) links.current.delete(id);
    for (const [id, lbl] of linkLabels.current) {
      if (!edgeIds.has(id)) {
        lbl.obj.removeFromParent();
        lbl.el.remove();
        linkLabels.current.delete(id);
      }
    }
    // Anything that left (playback going back) grows in again when it returns.
    for (const id of born.current.keys()) if (!ids.has(id) && !edgeIds.has(id)) born.current.delete(id);
    if (graph.nodes.length > 0) firstBuild.current = false;
  }, [graph, signature, labelRenderer]);

  const startV = useRef(new THREE.Vector3());
  const endV = useRef(new THREE.Vector3());
  const linkPositionUpdate = useCallback(
    (obj: THREE.Object3D, coords: { start: { x: number; y: number; z: number }; end: { x: number; y: number; z: number } }, link: GLink) => {
      const bundle = links.current.get(link.id);
      if (!bundle || bundle.object !== obj) return false;
      const s = cache.get(linkEnd(link.source)!);
      const t = cache.get(linkEnd(link.target)!);
      startV.current.set(coords.start.x, coords.start.y, coords.start.z);
      endV.current.set(coords.end.x, coords.end.y, coords.end.z);
      const k = tower ? 0.6 : 0.9;
      bundle.update(startV.current, endV.current, (s?.r ?? 4) * k, (t?.r ?? 4) * k);
      return true;
    },
    [cache, tower],
  );

  // Globe follows the extent of the map.
  const onEngineTick = useCallback(() => {
    if (tower) {
      let maxW = 0;
      for (const n of data.nodes) maxW = Math.max(maxW, Math.abs(n.x ?? 0) + n.r * 2, Math.abs(n.z ?? 0) + n.r * 2);
      towerAmbient.current?.setBounds(Math.max(50, maxW * 1.2), spacing * HALF_HEIGHT_PER_SPACING);
      return;
    }
    let max = 0;
    for (const n of data.nodes) {
      const d = Math.hypot(n.x ?? 0, n.y ?? 0, n.z ?? 0) + n.r * 3;
      if (d > max) max = d;
    }
    ambient.current?.setRadius(Math.max(70, max * 1.12));
  }, [data.nodes, tower, spacing]);

  // ---- Camera --------------------------------------------------------------
  const fit = useCallback(
    (ms = 900) => {
      const g = fg.current;
      if (!g) return;
      if (!tower) {
        g.zoomToFit(ms, 30);
        return;
      }
      // Frame the whole box, floor included, seen from a little above.
      const b = towerAmbient.current?.bounds() ?? { halfWidth: 80, halfHeight: 160 };
      const camera = g.camera() as THREE.PerspectiveCamera;
      const aspect = width / Math.max(1, height);
      const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      // Short spaces (map above the chat) frame a little tighter.
      const needH = b.halfHeight * (height < 430 ? 0.98 : 1.12);
      const needW = b.halfWidth * 1.75;
      const dist = Math.max(needH / tan, needW / (tan * aspect)) + b.halfWidth * 0.8;
      const az = Math.atan2(camera.position.x, camera.position.z) || 0.6;
      const el = 0.2;
      g.cameraPosition(
        { x: Math.sin(az) * Math.cos(el) * dist, y: Math.sin(el) * dist, z: Math.cos(az) * Math.cos(el) * dist },
        { x: 0, y: 0, z: 0 },
        ms,
      );
    },
    [tower, width, height],
  );

  useEffect(() => {
    if (fitNonce) fit();
  }, [fitNonce, fit]);

  // As the map grows (live or in playback), keep it framed, unless the
  // person has just been moving around it themselves.
  const nodeCount = data.nodes.length;
  useEffect(() => {
    if (!didFit.current) return;
    const t = setTimeout(() => {
      if (performance.now() - lastTouch.current > 8000) fit(900);
    }, 700);
    return () => clearTimeout(t);
  }, [nodeCount, fit]);

  // Re-frame when the map's space changes (rotating the phone, switching
  // between map-only and map-with-chat), once things have settled.
  useEffect(() => {
    if (!didFit.current) return;
    const t = setTimeout(() => fit(600), 350);
    return () => clearTimeout(t);
  }, [width, height, fit]);

  // Frame the map soon after it first appears, without waiting for it to settle.
  const hasNodes = data.nodes.length > 0;
  useEffect(() => {
    if (!hasNodes) return;
    const t = setTimeout(() => fit(1000), 900);
    return () => clearTimeout(t);
  }, [hasNodes, fit]);

  useEffect(() => {
    if (!focusRequest) return;
    const node = cache.get(focusRequest.id);
    const g = fg.current;
    if (!g || node?.x === undefined) return;
    const controls = g.controls() as OrbitControls;
    controls.autoRotate = false;
    const pos = new THREE.Vector3(node.x, node.y ?? 0, node.z ?? 0);
    const out = tower ? new THREE.Vector3(pos.x, 0, pos.z) : pos.clone();
    const dir = out.lengthSq() > 1 ? out.normalize() : new THREE.Vector3(0, 0, 1);
    if (tower) dir.y = 0.25;
    dir.normalize();
    const distance = (tower ? 170 : 230) + node.r * 12;
    const cam = pos.clone().addScaledVector(dir, distance);
    // On wide screens the inspector covers the right side: aim a little right
    // of the node so it sits in the visible part.
    const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), dir).normalize();
    const look = width > 640 ? pos.clone().addScaledVector(right, distance * 0.28) : pos;
    if (width > 640) cam.addScaledVector(right, distance * 0.28);
    g.cameraPosition({ x: cam.x, y: cam.y, z: cam.z }, { x: look.x, y: look.y, z: look.z }, 900);
    // Only when a focus is requested, not on resize.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequest, cache, tower]);

  // Stop spinning while a memory is open.
  useEffect(() => {
    const g = fg.current;
    if (!g) return;
    const controls = g.controls() as OrbitControls;
    if (selectedId) controls.autoRotate = false;
  }, [selectedId]);

  const extraRenderers = useMemo(() => [labelRenderer as unknown as THREE.WebGLRenderer], [labelRenderer]);

  return (
    <ForceGraph3D<NodeData, LinkData>
      ref={fg}
      width={width}
      height={height}
      graphData={data}
      backgroundColor={BACKGROUND}
      showNavInfo={false}
      controlType="orbit"
      extraRenderers={extraRenderers}
      rendererConfig={{ antialias: !light, alpha: false, powerPreference: "high-performance" }}
      warmupTicks={warmup}
      cooldownTicks={220}
      d3VelocityDecay={0.3}
      onEngineTick={onEngineTick}
      onEngineStop={() => {
        if (!didFit.current && data.nodes.length > 0) {
          didFit.current = true;
          setWarmup(0);
          fit(1200);
        }
      }}
      nodeThreeObject={nodeThreeObject}
      nodeThreeObjectExtend={false}
      nodeLabel={() => ""}
      onNodeHover={(n) => {
        setHoverId(n ? (n.id as string) : null);
        if (typeof document !== "undefined") document.body.style.cursor = n ? "pointer" : "";
      }}
      onNodeClick={(n) => {
        onSelectEdge?.(null);
        select(n.id as string);
      }}
      onBackgroundClick={() => {
        select(null);
        onSelectEdge?.(null);
      }}
      onLinkClick={(l) => {
        select(null);
        onSelectEdge?.(l.id as string);
      }}
      onLinkHover={(l) => {
        if (typeof document !== "undefined") document.body.style.cursor = l ? "pointer" : "";
      }}
      enableNodeDrag={!light}
      linkThreeObject={linkThreeObject}
      linkThreeObjectExtend={false}
      linkPositionUpdate={linkPositionUpdate as never}
      linkLabel={() => ""}
    />
  );
}
