"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ForceGraph3D, { type ForceGraphMethods, type LinkObject, type NodeObject } from "react-force-graph-3d";
import * as THREE from "three";
import { CSS2DObject, CSS2DRenderer } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import type { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { forceCollide, forceX, forceY, forceZ } from "d3-force-3d";
import type { MindEdge, MindNode } from "@/lib/mind/types";
import { HIGHLIGHT_MS, useMind } from "./mind-provider";
import { createLinkString, type LinkString } from "./mind3d/links";
import { seeded } from "./mind3d/visuals";
import { HALF_HEIGHT_PER_SPACING, createTowerAmbient, layerSpacing, type TowerAmbient } from "./mind3d/tower";
import { memoryColor, type MemoryVisual } from "./mind3d/memory";
import { createNetworkAmbient, type NetworkAmbient } from "./mind3d/network";
import { LOOKS, lookColor, type LookId } from "./mind3d/looks";
import { createLookMemory, massLight, memoryCrowd, setMemoryCrowd } from "./mind3d/look-memory";
import { createLookAmbient, type LookAmbient } from "./mind3d/look-ambient";
import { applyLayout, coreRadius } from "./mind3d/layouts";
import { maxPixelRatio, setupPipeline, type Pipeline } from "./mind3d/pipeline";
import { setDotPixelRatio } from "./mind3d/materials";
import { createFibreField, FIELD_MAX_EDGES, FIELD_MAX_NODES, type FibreField } from "./mind3d/fibre-field";
import { findTopics, topicColor } from "./mind3d/topics";

export type MapView = LookId;

/** A stable number from a string, for per-link randomness. */
const hashSeed = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967296;
};

/**
 * Steps from the most connected memory of each cluster (0 = that memory),
 * for layouts that grow outward from a root.
 */
function depthsFrom(graph: { nodes: MindNode[]; edges: MindEdge[] }) {
  const adj = new Map<string, string[]>();
  for (const n of graph.nodes) adj.set(n.id, []);
  for (const e of graph.edges) {
    adj.get(e.sourceId)?.push(e.targetId);
    adj.get(e.targetId)?.push(e.sourceId);
  }
  const depth = new Map<string, number>();
  const byDegree = [...graph.nodes].sort(
    (a, b) => (adj.get(b.id)?.length ?? 0) - (adj.get(a.id)?.length ?? 0) || a.createdAt.localeCompare(b.createdAt),
  );
  for (const root of byDegree) {
    if (depth.has(root.id)) continue;
    depth.set(root.id, 0);
    const queue = [root.id];
    while (queue.length) {
      const id = queue.shift()!;
      for (const next of adj.get(id) ?? []) {
        if (depth.has(next)) continue;
        depth.set(next, depth.get(id)! + 1);
        queue.push(next);
      }
    }
  }
  return depth;
}

type NodeData = { id: string; data: MindNode; degree: number; r: number };
type LinkData = { id: string; data: MindEdge };
type GNode = NodeObject<NodeData>;
type GLink = LinkObject<NodeData, LinkData>;
type Graph = ForceGraphMethods<GNode, GLink>;

export const BACKGROUND = "#020306";

/** Never drawn: link lines on the field maps exist only to be tapped. */
const pickLineMaterial = new THREE.LineBasicMaterial({ visible: false });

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

/**
 * Pushes memories out from the tower's centre line toward a ring of their
 * own, so they fill the width of the box instead of piling up in the middle.
 */
function forceSpread(radius: () => number) {
  let list: GNode[] = [];
  const force = (alpha: number) => {
    const target = radius();
    for (const n of list) {
      const x = n.x ?? 0;
      const z = n.z ?? 0;
      const d = Math.hypot(x, z) || 0.001;
      const want = target * (0.3 + 0.7 * seeded(`${n.id}:ring`)());
      const k = (want - d) * 0.06 * alpha;
      n.vx = (n.vx ?? 0) + (x / d) * k;
      n.vz = (n.vz ?? 0) + (z / d) * k;
    }
  };
  force.initialize = (nodes: GNode[]) => {
    list = nodes;
  };
  return force;
}

interface NodeEntry {
  visual: MemoryVisual;
  group: THREE.Group;
  radius: number;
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
  round = false,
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
  /** Drawn inside a round window: names stay inside the circle, the frame leaves room for them. */
  round?: boolean;
}) {
  const roundRef = useRef(round);
  useEffect(() => {
    roundRef.current = round;
  }, [round]);
  const look = LOOKS[view] ?? LOOKS.tower;
  const tower = look.layout === "tower";
  const classic = look.id === "tower" || look.id === "globe";
  const fieldStyle = look.field;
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
  const links = useRef(new Map<string, LinkString>());
  const linkLabels = useRef(new Map<string, { el: HTMLDivElement; obj: CSS2DObject }>());
  /** Where along each in-use string its label fits (0..1), from the placement pass. */
  const linkSpots = useRef(new Map<string, number>());
  // When each memory and link appeared, so they grow in instead of popping.
  const born = useRef(new Map<string, number>());
  const firstBuild = useRef(true);
  const networkAmbient = useRef<NetworkAmbient | null>(null);
  const lookAmbient = useRef<LookAmbient | null>(null);
  const towerAmbient = useRef<TowerAmbient | null>(null);
  const pipeline = useRef<Pipeline | null>(null);
  const field = useRef<FibreField | null>(null);
  /** The field's order of memories and connections (index = slot in its textures). */
  const fieldIndex = useRef<{ nodes: GNode[]; edges: { id: string; a: string; b: string }[] }>({ nodes: [], edges: [] });
  /** Roughly how far the map reaches from its centre, for fog and detail. */
  const extent = useRef(150);
  /** Where the ground is, for maps that stand on one. */
  const floorY = useRef(-100);
  const didFit = useRef(false);
  const fittedExtent = useRef(0);
  const lastAutoFit = useRef(0);
  const fitRef = useRef<((ms?: number) => void) | null>(null);
  /** When the person last moved the camera themselves. */
  const lastTouch = useRef(0);

  const data = useMemo(() => cache.reconcile(graph), [cache, graph]);
  const signature = useMemo(() => visualSignature(graph), [graph]);
  // Topics come from the whole map, so playback keeps each memory's colour and place.
  const topics = useMemo(() => (fieldStyle ? findTopics(fullGraph.nodes, fullGraph.edges) : null), [fieldStyle, fullGraph]);
  const topicsRef = useRef(topics);
  useEffect(() => {
    topicsRef.current = topics;
  }, [topics]);
  // On the field maps only the memories that matter most carry a name, so
  // a big mind stays readable (and light: no thousands of labels).
  const labelled = useMemo(() => {
    if (!fieldStyle) return null;
    const degree = new Map<string, number>();
    for (const e of graph.edges) {
      degree.set(e.sourceId, (degree.get(e.sourceId) ?? 0) + 1);
      degree.set(e.targetId, (degree.get(e.targetId) ?? 0) + 1);
    }
    const rank = (n: MindNode) => (n.pinned ? 4 : 0) + n.importance + Math.min(degree.get(n.id) ?? 0, 10) * 0.5;
    const top = [...graph.nodes].sort((a, b) => rank(b) - rank(a) || b.createdAt.localeCompare(a.createdAt));
    return new Set(top.slice(0, light ? 18 : 36).map((n) => n.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fieldStyle, graph]);
  const labelledRef = useRef(labelled);
  useEffect(() => {
    labelledRef.current = labelled;
  }, [labelled]);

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

  // ---- Scene set-up: drawing pipeline, studio, forces, controls -----------
  useEffect(() => {
    const g = fg.current;
    if (!g) return;
    const scene = g.scene();
    const renderer = g.renderer() as THREE.WebGLRenderer;
    const composer = g.postProcessingComposer();
    // Each look sets its own glow: the tower barely any, star fields a lot.
    const pipe = setupPipeline(renderer, composer, {
      bloom: look.bloom,
      exposure: look.exposure,
      tone: look.lightTheme ? "neutral" : "aces",
      lens: classic ? null : look.lightTheme ? { vignette: 0.12, grain: 0.018 } : { vignette: 0.38, grain: 0.03 },
    });
    pipeline.current = pipe;
    setDotPixelRatio(renderer.getPixelRatio());
    if (typeof window !== "undefined" && new URLSearchParams(window.location.search).has("gpu")) {
      // ?gpu: lets a test read live GPU resource counts (leak checks).
      (window as unknown as { __mindGpu?: () => unknown }).__mindGpu = () => ({
        ...renderer.info.memory,
        programs: renderer.info.programs?.length ?? 0,
        canvas: [renderer.domElement.width, renderer.domElement.height],
        field: field.current ? { ...field.current.bounds(), cam: g.camera().position.toArray(), extent: extent.current, fitted: fittedExtent.current } : null,
      });
    }
    // A narrower lens: spheres near the edges stay round instead of
    // stretching, as they do with a wide-angle view on a tall phone screen.
    const cam = g.camera() as THREE.PerspectiveCamera;
    cam.fov = look.fov ?? 34;
    cam.updateProjectionMatrix();

    // force-graph brings its own flat ambient and top light, which wash out
    // any shading; the network's studio lights replace them, and the
    // tower's own shaders need none.
    (g as unknown as { lights: (list: THREE.Light[]) => void }).lights([]);
    const tamb = look.ambient === "tower" ? createTowerAmbient(light) : null;
    const namb = look.id === "globe" ? createNetworkAmbient(scene, renderer, light) : null;
    const lamb = !tamb && !namb ? createLookAmbient(scene, renderer, look, light) : null;
    if (tamb) scene.background = new THREE.Color(BACKGROUND);
    scene.fog = new THREE.Fog(look.background, 200, 900);
    const ambientGroup = (tamb ?? namb ?? lamb)!.group;
    scene.add(ambientGroup);
    networkAmbient.current = namb;
    towerAmbient.current = tamb;
    lookAmbient.current = lamb;
    const fld = look.field ? createFibreField(look.field, light, look.activeColor) : null;
    if (fld) scene.add(fld.group);
    field.current = fld;

    const controls = g.controls() as OrbitControls;
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.rotateSpeed = 0.55;
    controls.zoomSpeed = 0.9;
    controls.autoRotate = true;
    controls.autoRotateSpeed = tower ? 0.32 : look.layout === "disc" || look.layout === "orbits" ? 0.25 : 0.4;
    controls.minDistance = 12;
    // Far enough to frame a mind of thousands of memories on a tall screen.
    controls.maxDistance = 30000;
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

    (g.d3Force("charge") as unknown as { strength: (n: number) => void } | undefined)?.strength(tower ? -140 : -130);
    const linkForce = g.d3Force("link") as unknown as
      | { distance: (n: number) => typeof linkForce; strength: (n: number) => typeof linkForce }
      | undefined;
    linkForce?.distance(tower ? 60 : 48);
    linkForce?.strength(tower ? 0.06 : 0.35);

    return () => {
      clearTimeout(resume);
      controls.removeEventListener("start", onStart);
      controls.removeEventListener("end", onEnd);
      pipe.dispose();
      pipeline.current = null;
      namb?.dispose();
      lamb?.dispose();
      fld?.dispose();
      field.current = null;
      lookAmbient.current = null;
      scene.fog = null;
      scene.remove(ambientGroup);
    };
    // Rebuilt only when the canvas is (it is keyed by look).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [light, tower]);

  // Tower: memories hang in layers by importance, spread across the box.
  // Sized for the whole map, so playback grows it in place.
  const spacing = layerSpacing(fullGraph.nodes.length);
  const aspect = width / Math.max(1, height);
  const fullCountRef = useRef(fullGraph.nodes.length);
  useEffect(() => {
    fullCountRef.current = fullGraph.nodes.length;
    setMemoryCrowd(fullGraph.nodes.length);
  }, [fullGraph.nodes.length]);
  // Layouts that depend on how memories connect re-shape when that changes.
  const depths = useMemo(() => (look.layout === "tree" || look.layout === "radial" ? depthsFrom(fullGraph) : null), [fullGraph, look.layout]);
  const layoutKey = depths
    ? [...depths.values()].join(",")
    : topics
      ? `${fullGraph.nodes.length}:${[...topics.topic.values()].join(",")}`
      : look.layout === "orbits" || look.layout === "helix" || look.layout === "street" || look.layout === "spikes"
      ? fullGraph.nodes.length
      : 0;
  const depthRef = useRef(depths);
  useEffect(() => {
    depthRef.current = depths;
  }, [depths]);
  const aspectRef = useRef(aspect);
  useEffect(() => {
    aspectRef.current = aspect;
  }, [aspect]);
  useEffect(() => {
    const g = fg.current;
    if (!g) return;
    // Memories never overlap, whatever their size.
    const few = THREE.MathUtils.clamp(2.1 - fullCountRef.current / 40, 1.2, 2);
    // Packed forms (a core, a heat blob) let memories crowd closer.
    const packed = look.layout === "core" ? 0.8 : 1;
    g.d3Force("collide", forceCollide<GNode>((n) => (n.r * few * 1.25 * (look.nodeScale ?? 1) + 6) * packed) as never);
    if (tower) {
      g.d3Force("y", forceY<GNode>((n) => (n.data.importance - 3) * spacing).strength(0.55) as never);
      g.d3Force("x", forceX<GNode>(0).strength(0.04) as never);
      g.d3Force("z", forceZ<GNode>(0).strength(0.04) as never);
      // A box about as wide as the space it's shown in allows, so a short,
      // wide map (above the chat) isn't a thin strip in the middle.
      const halfHeight = spacing * HALF_HEIGHT_PER_SPACING;
      g.d3Force(
        "spread",
        forceSpread(() => halfHeight * THREE.MathUtils.clamp(aspectRef.current * 0.55, 0.3, 0.85)) as never,
      );
      return;
    }
    // Every other look gives the mind its own shape (a brain, a galaxy, a
    // helix...) on top of the usual pull between linked memories. Taller
    // than wide on a phone held upright, so it fills the screen.
    const charge = g.d3Force("charge") as unknown as { strength: (n: number) => void } | undefined;
    const linkForce = g.d3Force("link") as unknown as
      | { distance: (n: number) => unknown; strength: (n: number) => unknown }
      | undefined;
    const rings = applyLayout<GNode>(
      (name, force) => g.d3Force(name, force as never),
      look.layout,
      {
        count: fullCountRef.current,
        order: (id) => cache.order(id),
        depth: (id) => depthRef.current?.get(id) ?? 0,
        portrait: aspect < 0.9,
        topic: (id) => {
          const tp = topicsRef.current;
          const index = tp?.topic.get(id) ?? 0;
          const total = Math.max(1, fullCountRef.current);
          return { index, count: tp?.count ?? 1, share: (tp?.sizes[index] ?? total) / total };
        },
      },
      charge,
      linkForce,
    );
    lookAmbient.current?.setRings(rings ?? []);
    // Let the new shape take hold (the engine may not have started yet).
    try {
      g.d3ReheatSimulation();
    } catch {
      // It starts with these forces anyway.
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tower, spacing, aspect, look.layout, layoutKey]);

  // The field is rebuilt (in place, same buffers) whenever the graph changes.
  useEffect(() => {
    const fld = field.current;
    if (!fld) return;
    const ordered = [...data.nodes].sort((a, b) => cache.order(a.id) - cache.order(b.id)).slice(0, FIELD_MAX_NODES);
    const slot = new Map(ordered.map((n, i) => [n.id, i]));
    const mass = look.field === "mass";
    const white = new THREE.Color("#eef3fa");
    fld.setGraph(
      ordered.map((n) => ({
        id: n.id,
        importance: n.data.importance,
        degree: n.degree,
        color: mass ? white : new THREE.Color(topicColor(topics?.topic.get(n.id) ?? 0)),
      })),
      data.links
        .filter((l) => slot.has(linkEnd(l.source)!) && slot.has(linkEnd(l.target)!))
        .slice(0, FIELD_MAX_EDGES)
        .map((l) => ({ a: slot.get(linkEnd(l.source)!)!, b: slot.get(linkEnd(l.target)!)!, weight: l.data.weight ?? 1 })),
    );
    fieldIndex.current = {
      nodes: ordered,
      edges: data.links
        .filter((l) => slot.has(linkEnd(l.source)!) && slot.has(linkEnd(l.target)!))
        .slice(0, FIELD_MAX_EDGES)
        .map((l) => ({ id: l.id, a: l.data.sourceId, b: l.data.targetId })),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, topics]);

  // ---- Animation loop ------------------------------------------------------
  useEffect(() => {
    let raf = 0;
    const clock = new THREE.Clock();
    const camPos = new THREE.Vector3();
    const tmp = new THREE.Vector3();
    const toCam = new THREE.Vector3();
    const camRight = new THREE.Vector3();
    const resolution = new THREE.Vector2();
    // Full sharpness (the screen's own 3x) unless the device can't keep up,
    // then 2x, never lower: below 2x lines and dust turn visibly soft. Start-up
    // (building the scene, compiling shaders) is ignored, and once frames are
    // smooth again it steps back up.
    let frames = 0;
    let since = performance.now();
    let slow = 0;
    let fast = 0;
    let labelFrame = 0;
    // ?sharp keeps full resolution whatever the frame rate (for checking).
    const forceSharp = typeof location !== "undefined" && new URLSearchParams(location.search).has("sharp");
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const t = clock.getElapsedTime();
      const g = fg.current;
      if (g && !forceSharp && t > 5) {
        frames++;
        const elapsed = performance.now() - since;
        if (elapsed > 2000) {
          const fps = (frames * 1000) / elapsed;
          const ratio = g.renderer().getPixelRatio();
          const max = maxPixelRatio();
          slow = fps < 40 ? slow + 1 : 0;
          fast = fps > 56 ? fast + 1 : 0;
          const next = slow >= 2 && ratio > 2 ? 2 : fast >= 3 && ratio < max ? max : ratio;
          if (next !== ratio) {
            pipeline.current?.setPixelRatio(next);
            setDotPixelRatio(next);
            slow = 0;
            fast = 0;
          }
          frames = 0;
          since = performance.now();
        }
      } else if (t <= 5) {
        frames = 0;
        since = performance.now();
      }
      if (g && labelFrame % 30 === 0) {
        // What is really drawn, for anyone checking (canvas and every target).
        const m = pipeline.current?.measure();
        if (m) g.renderer().domElement.dataset.drawn = JSON.stringify(m);
      }
      const now = Date.now();
      const { selectedId: sel, focusId: fid, focusSet: fs, matches: m, highlights: hls, count, edgeId } = live.current;
      const camera = g?.camera();
      if (camera) camPos.copy(camera.position);
      if (camera) camRight.setFromMatrixColumn(camera.matrixWorld, 0);
      towerAmbient.current?.tick(t);
      if (camera) networkAmbient.current?.tick(camera);
      if (camera) lookAmbient.current?.tick(camera, t);

      // Fog that follows the camera: the far side of the map recedes.
      const scene = g?.scene();
      if (scene?.fog instanceof THREE.Fog && camera) {
        const d = camPos.length();
        const r = extent.current;
        scene.fog.near = Math.max(1, d - r * 0.4);
        // The thread mass recedes harder, for front-to-back depth.
        scene.fog.far = d + r * (tower ? 2.4 : look.ambient === "paper" ? 4 : look.node === "tuft" ? 1.3 : 2.8);
      }

      const nowMs = performance.now();
      const growOf = (id: string, ms: number) => {
        const b = born.current.get(id);
        return b === undefined ? 1 : THREE.MathUtils.clamp((nowMs - b) / ms, 0, 1);
      };

      // While he's using memories, everything else steps back so what he
      // uses stands out at a glance.
      let anyActive = false;
      for (const h of hls.values()) if (now - h.at < HIGHLIGHT_MS * 0.8) anyActive = true;
      const usingNow = anyActive && !fs && !m;

      const fld = field.current;
      if (fld && camera && g) {
        const idx = fieldIndex.current;
        const pos = fld.positions;
        const st = fld.states;
        idx.nodes.forEach((n, i) => {
          pos[i * 4] = n.x ?? 0;
          pos[i * 4 + 1] = n.y ?? 0;
          pos[i * 4 + 2] = n.z ?? 0;
          pos[i * 4 + 3] = n.r * 0.6;
          const hl = hls.get(n.id);
          const age = hl ? (now - hl.at) / HIGHLIGHT_MS : 1;
          const active = hl && age < 1 ? 1 - age : 0;
          const dimmed = (fs && !fs.has(n.id)) || (m && !m.has(n.id));
          st[i * 4] = active;
          st[i * 4 + 1] = dimmed ? 0.12 : usingNow && active === 0 && n.id !== sel ? 0.3 : 1;
          // Grows in: fibres reach out from the peak.
          const grow = growOf(n.id, 1300);
          st[i * 4 + 2] = 1 - Math.pow(1 - grow, 3);
          st[i * 4 + 3] = n.id === sel || n.id === fid ? 1 : 0;
        });
        const es = fld.edgeStates;
        idx.edges.forEach((e, i) => {
          const hl = hls.get(e.id);
          const active = hl ? Math.max(0, 1 - (now - hl.at) / HIGHLIGHT_MS) : 0;
          const touches = fid ? e.a === fid || e.b === fid : false;
          const inMatch = m ? m.has(e.a) && m.has(e.b) : true;
          es[i * 4] = Math.min(1, active * 1.15);
          es[i * 4 + 1] = fs ? (touches || e.id === edgeId ? 1 : 0.1) : inMatch ? (usingNow && active === 0 ? 0.25 : 1) : 0.1;
          es[i * 4 + 2] = growOf(e.id, 1100);
          es[i * 4 + 3] = e.id === edgeId ? 1 : 0;
        });
        fld.commitPositions(idx.nodes.length);
        fld.commitStates();
        const cam = camera as THREE.PerspectiveCamera;
        fld.setView(g.renderer().getPixelRatio(), sizeRef.current.height, cam.fov);
      }

      const riser = look.node === "riser";
      for (const entry of nodes.current.values()) {
        const hl = hls.get(entry.id);
        const age = hl ? (now - hl.at) / HIGHLIGHT_MS : 1;
        const active = hl && age < 1 ? 1 - age : 0;
        const dimmed = (fs && !fs.has(entry.id)) || (m && !m.has(entry.id));
        const isSel = entry.id === sel;

        // Grow in: a quick overshoot, like a bubble forming.
        const grow = growOf(entry.id, 750);
        const c1 = 1.70158;
        const ease = grow >= 1 ? 1 : 1 + (c1 + 1) * Math.pow(grow - 1, 3) + c1 * Math.pow(grow - 1, 2);
        entry.group.scale.setScalar(Math.max(0.001, ease));

        entry.group.getWorldPosition(tmp);
        const dist = tmp.distanceTo(camPos);
        toCam.copy(camPos).sub(tmp).normalize();
        if (riser) {
          // Street rise: the line drops from the memory to the map below.
          const drop = Math.max(0, tmp.y - floorY.current) / Math.max(0.001, entry.group.scale.y);
          const stem = entry.group.getObjectByName("stem");
          const foot = entry.group.getObjectByName("foot");
          if (stem) stem.scale.y = drop;
          if (foot) foot.position.y = -drop;
        }
        entry.visual.animate({
          time: t,
          alpha: dimmed ? 0.14 : usingNow && active === 0 && !isSel ? 0.28 : 1,
          active,
          selected: isSel,
          focused: entry.id === fid,
          closeness: THREE.MathUtils.clamp(1 - (dist - entry.radius * 8) / (entry.radius * 30), 0, 1),
          toCamera: toCam,
        });

        // Labels: few memories → all labelled; otherwise the important / active ones.
        // Every memory may be labelled; the placement pass below hides the
        // ones that would collide, keeping the most important.
        const showLabel = !dimmed;
        void count;
        // Fade labels with distance so the far side stays calm.
        // (Tags with a backing stay readable over a busy floor, so they fade less.)
        const depth = THREE.MathUtils.clamp(1.35 - dist / (extent.current * 4.5), look.labels === "tag" ? 0.9 : 0.45, 1);
        const emphasis = isSel || entry.id === fid || active > 0;
        const opacity = showLabel && (emphasis || !entry.crowded) && grow > 0.6 ? (emphasis ? 1 : depth) : 0;
        const st = entry.label.style;
        const next = opacity.toFixed(2);
        if (st.opacity !== next) st.opacity = next;
        if ((entry.label.dataset.on === "1") !== emphasis) entry.label.dataset.on = emphasis ? "1" : "0";
      }

      // Every few frames, place labels so none sits on another label or on
      // another memory: try the right side, then the left, else hide it.
      if (camera && ++labelFrame % 4 === 0) {
        const w = sizeRef.current.width;
        const h = sizeRef.current.height;
        const toScreen = (v: THREE.Vector3) => {
          v.project(camera);
          return { x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h, behind: v.z > 1 };
        };
        const entries = [...nodes.current.values()];
        const discs = entries.map((entry) => {
          entry.group.getWorldPosition(tmp);
          const dist = tmp.distanceTo(camPos);
          const edge = tmp.clone().addScaledVector(camRight, entry.radius * entry.group.scale.x);
          const c = toScreen(tmp);
          const e = toScreen(edge);
          return { entry, ...c, r: Math.hypot(e.x - c.x, e.y - c.y), dist };
        });
        // The strip across the top holds the map switch and the readout.
        const isRound = roundRef.current;
        const placed: { x: number; y: number; w: number; h: number }[] =
          tower || isRound ? [] : [{ x: 0, y: 0, w, h: 40 }, { x: 0, y: 0, w: 110, h: 52 }];
        // In a round window a name must sit wholly inside the circle.
        const ringR = Math.min(w, h) / 2 - 6;
        const inRing = (rect: { x: number; y: number; w: number; h: number }) =>
          !isRound ||
          [
            [rect.x, rect.y],
            [rect.x + rect.w, rect.y],
            [rect.x, rect.y + rect.h],
            [rect.x + rect.w, rect.y + rect.h],
          ].every(([px, py]) => Math.hypot(px - w / 2, py - h / 2) < ringR);
        // The tower's layer names count as taken space, so memory labels move off them.
        const canvasEl = fg.current?.renderer().domElement;
        if (canvasEl && (tower || look.ambient === "streets")) {
          const cr = canvasEl.getBoundingClientRect();
          canvasEl.parentElement?.parentElement?.querySelectorAll<HTMLElement>(".mind-tick").forEach((el) => {
            const r = el.getBoundingClientRect();
            if (!r.width || el.style.display === "none") return;
            const rect = { x: r.left - cr.left, y: r.top - cr.top, w: r.width, h: r.height };
            if (!tower) {
              // Street time marks: hidden under the switch strip or off the
              // edge; otherwise memory names keep clear of them.
              const off = rect.y < 42 || rect.x < 0 || rect.x + rect.w > w || rect.y + rect.h > h;
              const vis = off ? "hidden" : "visible";
              if (el.style.visibility !== vis) el.style.visibility = vis;
              if (off) return;
            }
            placed.push(rect);
          });
        }
        const hitsDisc = (rect: { x: number; y: number; w: number; h: number }, self: NodeEntry) =>
          discs.some((d) => {
            if (d.entry === self || d.behind) return false;
            const cx = THREE.MathUtils.clamp(d.x, rect.x, rect.x + rect.w);
            const cy = THREE.MathUtils.clamp(d.y, rect.y, rect.y + rect.h);
            return Math.hypot(d.x - cx, d.y - cy) < d.r * 0.9 + 1;
          });
        const hitsDiscAny = (rect: { x: number; y: number; w: number; h: number }, d: (typeof discs)[number]) => {
          const cx = THREE.MathUtils.clamp(d.x, rect.x, rect.x + rect.w);
          const cy = THREE.MathUtils.clamp(d.y, rect.y, rect.y + rect.h);
          return Math.hypot(d.x - cx, d.y - cy) < d.r + 2;
        };
        const hitsLabel = (rect: { x: number; y: number; w: number; h: number }) =>
          placed.some(
            (p) => rect.x < p.x + p.w + 4 && rect.x + rect.w + 4 > p.x && rect.y < p.y + p.h + 2 && rect.y + rect.h + 2 > p.y,
          );
        const ranked = discs
          .map((d) => {
            const hl = hls.get(d.entry.id);
            const hot = d.entry.id === sel || d.entry.id === fid || Boolean(hl && now - hl.at < HIGHLIGHT_MS);
            return { ...d, hot };
          })
          .sort((a, b) => Number(b.hot) - Number(a.hot) || b.entry.radius - a.entry.radius || a.dist - b.dist);
        for (const r of ranked) {
          if (!r.entry.labelW) r.entry.labelW = r.entry.label.offsetWidth;
          const est = labelBox(r.entry.label.textContent ?? "", light);
          const box = { w: r.entry.labelW || est.w, h: r.entry.label.offsetHeight || est.h };
          const gap = fieldStyle ? Math.max(4, r.r * 0.5) + 3 : r.r + 5;
          const right = { x: r.x + gap, y: r.y - box.h / 2, w: box.w, h: box.h };
          const left = { x: r.x - gap - box.w, y: r.y - box.h / 2, w: box.w, h: box.h };
          const fits = (rect: typeof right) =>
            !hitsLabel(rect) && !hitsDisc(rect, r.entry) && rect.x > 2 && rect.x + rect.w < w - 2 && inRing(rect);
          let side: 1 | -1 | 0 = fits(right) ? 1 : fits(left) ? -1 : 0;
          if (side === 0 && r.hot) side = inRing(right) && right.x + right.w < w - 2 ? 1 : inRing(left) ? -1 : 0;
          r.entry.crowded = side === 0 || r.behind;
          if (side !== 0 && !r.behind) {
            placed.push(side === 1 ? right : left);
            r.entry.labelObj.center.set(side === 1 ? -gap / box.w : 1 + gap / box.w, 0.5);
          }
        }

        // Link labels: for each string in use or tapped, try spots along it
        // until one is clear of memories and labels; otherwise leave it off.
        linkSpots.current.clear();
        const pt = new THREE.Vector3();
        for (const bundle of links.current.values()) {
          const lid = (bundle.object.userData as { id: string }).id;
          const lhl = hls.get(lid);
          const on = lid === edgeId || Boolean(lhl && now - lhl.at < HIGHLIGHT_MS * 0.8);
          const lbl = linkLabels.current.get(lid);
          if (!on || !lbl) continue;
          const lw = lbl.el.offsetWidth || 60;
          const lh = lbl.el.offsetHeight || 16;
          for (const t of [0.5, 0.4, 0.6, 0.3, 0.7]) {
            const sp = toScreen(bundle.pointAt(t, pt));
            if (sp.behind) continue;
            const rect = { x: sp.x - lw / 2, y: sp.y - lh / 2, w: lw, h: lh };
            if (rect.x < 2 || rect.x + rect.w > w - 2 || rect.y < 2 || rect.y + rect.h > h - 2) continue;
            if (hitsLabel(rect) || discs.some((d) => !d.behind && hitsDiscAny(rect, d))) continue;
            placed.push(rect);
            linkSpots.current.set(lid, t);
            break;
          }
        }
      }

      const canvasSize = g ? g.renderer().getSize(resolution) : null;
      for (const bundle of links.current.values()) {
        const edge = bundle.object.userData as { source: string; target: string; id: string };
        const touches = fid ? edge.source === fid || edge.target === fid : false;
        const inMatch = m ? m.has(edge.source) && m.has(edge.target) : true;
        const id = edge.id;
        // Lit only when this exact connection is being used, never because a
        // memory at one end is.
        const hl = hls.get(id);
        const active = hl ? Math.max(0, 1 - (now - hl.at) / HIGHLIGHT_MS) : 0;
        const isEdge = id === edgeId;
        const lit = touches || isEdge;
        const base = fs ? (lit ? 0.9 : 0.1) : inMatch ? (usingNow && active === 0 && !lit ? 0.18 : look.lineOpacity * (look.node === "riser" ? memoryCrowd() : 1)) : 0.1;
        if (canvasSize) bundle.setResolution(canvasSize.x, canvasSize.y);
        // A new link draws itself from one memory to the other.
        const grow = growOf(id, 1100);
        bundle.animate({ time: t, grow, opacity: grow > 0.001 ? base : 0, active: Math.min(1, active * 1.15), selected: lit });
        // Say what the link means when it's the one tapped, or while it's in use.
        const lbl = linkLabels.current.get(id);
        if (lbl) {
          // Shown only where the placement pass found a clear spot along the
          // string, so it never covers a memory or another label.
          const spot = linkSpots.current.get(id);
          const show = (isEdge || active > 0.25) && grow >= 1 && spot !== undefined;
          const next = show ? "1" : "0";
          if (lbl.el.style.opacity !== next) lbl.el.style.opacity = next;
          if (show) bundle.pointAt(spot, lbl.obj.position);
        }
      }
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [light, tower]);

  // ---- Object factories ----------------------------------------------------
  const nodeThreeObject = useCallback(
    (n: GNode) => {
      // A rebuilt node replaces its old label element.
      const previous = nodes.current.get(n.id);
      previous?.labelObj.removeFromParent();
      previous?.label.remove();
      for (const el of previous?.group.userData.facetEls ?? []) (el as HTMLElement).remove();
      // Memories read larger while there are only a few of them.
      const few = THREE.MathUtils.clamp(2.1 - fullCountRef.current / 40, 1.2, 2);
      const radius = n.r * (tower ? few : few * 0.95) * (look.nodeScale ?? 1);
      const visual = createLookMemory(n.data, radius, look, light);
      if (fieldStyle) {
        if (!born.current.has(n.id)) {
          const order = firstBuild.current ? cache.order(n.id) : 0;
          born.current.set(n.id, performance.now() + Math.min(order * 60, 2400));
        }
        if (!labelledRef.current?.has(n.id)) {
          // Drawn by the field; tappable, but no name of its own.
          nodes.current.delete(n.id);
          return visual.group;
        }
      }
      visual.group.userData.facetEls = [...visual.group.children]
        .filter((c): c is CSS2DObject => c instanceof CSS2DObject)
        .map((c) => c.element);
      const label = document.createElement("div");
      label.className = "mind-label";
      label.dataset.style = fieldStyle ? "field" : look.labels === "tag" ? "network" : look.labels === "plain" ? "tower" : look.labels;
      label.textContent = n.data.label.length > 32 ? `${n.data.label.slice(0, 31)}…` : n.data.label;
      label.style.opacity = "0";
      // Anchored at the memory's centre; the placement pass puts it beside.
      const obj = new CSS2DObject(label);
      obj.center.set(-0.1, 0.5);
      visual.group.add(obj);
      if (!born.current.has(n.id)) {
        // On first open everything grows in quickly, oldest first; later
        // memories grow in as they're made.
        const order = firstBuild.current ? cache.order(n.id) : 0;
        born.current.set(n.id, performance.now() + order * 90);
      }
      nodes.current.set(n.id, {
        visual,
        group: visual.group,
        radius,
        label,
        labelObj: obj,
        id: n.id,
        // Hidden until the placement pass has placed it (no flash of piled labels).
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
      if (fieldStyle) {
        // The field draws the string; this invisible line is only for tapping it.
        if (!born.current.has(l.id)) {
          const start = Math.max(born.current.get(l.data.sourceId) ?? 0, born.current.get(l.data.targetId) ?? 0);
          born.current.set(l.id, Math.max(performance.now(), start) + 350);
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(6), 3));
        const line = new THREE.Line(geo, pickLineMaterial);
        // Skipped by the renderer (no GPU buffers), still hit by taps.
        line.visible = false;
        line.userData = { source: l.data.sourceId, target: l.data.targetId, id: l.id };
        links.current.delete(l.id);
        return line;
      }
      const s = cache.get(linkEnd(l.source)!);
      const t = cache.get(linkEnd(l.target)!);
      const color = (n: GNode | undefined) =>
        !n
          ? new THREE.Color("#c9c0b6")
          : classic
            ? memoryColor(tower ? "tower" : "network", n.data.importance)
            : new THREE.Color(lookColor(look, n.data.importance));
      // One stored connection, one string.
      const bundle = createLinkString(
        color(s),
        color(t),
        {
          curve: look.curve,
          thread: look.thread,
          threadMix: look.threadMix,
          light: look.light,
          width: look.lineWidth,
          activeColor: look.activeColor,
          additive: look.additive,
          bellyMix: tower,
          seed: hashSeed(l.id),
        },
        l.data.weight ?? 1,
      );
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
        for (const el of entry.group.userData.facetEls ?? []) (el as HTMLElement).remove();
        nodes.current.delete(id);
      }
    }
    // Sweep any label element that no longer belongs to a shown memory.
    const current = new Set<Element>([...nodes.current.values()].map((e) => e.label));
    for (const e of nodes.current.values()) for (const el of e.group.userData.facetEls ?? []) current.add(el);
    for (const el of labelRenderer.domElement.querySelectorAll<HTMLDivElement>(".mind-label, .mind-facet")) {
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
      if (fieldStyle) {
        const line = obj as THREE.Line;
        const attr = line.geometry?.getAttribute("position") as THREE.BufferAttribute | undefined;
        if (attr) {
          attr.setXYZ(0, coords.start.x, coords.start.y, coords.start.z);
          attr.setXYZ(1, coords.end.x, coords.end.y, coords.end.z);
          line.geometry.boundingSphere = null;
        }
        return true;
      }
      const bundle = links.current.get(link.id);
      if (!bundle || bundle.object !== obj) return false;
      const s = cache.get(linkEnd(link.source)!);
      const t = cache.get(linkEnd(link.target)!);
      startV.current.set(coords.start.x, coords.start.y, coords.start.z);
      endV.current.set(coords.end.x, coords.end.y, coords.end.z);
      // The memories' drawn radius, so the string ends at their surface.
      const k = THREE.MathUtils.clamp(2.1 - fullCountRef.current / 40, 1.2, 2) * (tower ? 1 : 0.95) * (look.nodeScale ?? 1);
      bundle.update(startV.current, endV.current, (s?.r ?? 4) * k, (t?.r ?? 4) * k);
      return true;
    },
    [cache, tower, look.nodeScale, fieldStyle],
  );

  // Globe follows the extent of the map.
  const onEngineTick = useCallback(() => {
    // Facets reach about four radii out from their memory.
    if (tower) {
      // The box hugs most memories (an outlier may poke out a little).
      const few = THREE.MathUtils.clamp(2.1 - fullCountRef.current / 40, 1.2, 2);
      const reach = data.nodes
        .map((n) => Math.max(Math.abs(n.x ?? 0), Math.abs(n.z ?? 0)) + n.r * few * 3)
        .sort((a, b) => a - b);
      const maxW = reach.length ? reach[Math.floor((reach.length - 1) * 0.9)] : 0;
      const halfHeight = spacing * HALF_HEIGHT_PER_SPACING;
      towerAmbient.current?.setBounds(Math.max(50, maxW * 1.1), halfHeight);
      extent.current = Math.max(halfHeight, maxW);
      return;
    }
    let max = 0;
    let floor = 0;
    for (const n of data.nodes) {
      const d = Math.hypot(n.x ?? 0, n.y ?? 0, n.z ?? 0) + n.r * 6;
      if (d > max) max = d;
      floor = Math.min(floor, (n.y ?? 0) - n.r * 4);
    }
    extent.current = Math.max(60, max);
    floorY.current = floor - 18;
    if (fieldStyle && data.nodes.length > 0) {
      // While a big mind is still spreading out, keep it framed.
      const now = performance.now();
      const ratio = extent.current / Math.max(1, fittedExtent.current);
      if ((ratio > 1.15 || ratio < 0.8) && now - lastAutoFit.current > 1500 && now - lastTouch.current > 8000) {
        lastAutoFit.current = now;
        fittedExtent.current = extent.current;
        fitRef.current?.(700);
      }
    }
    if (look.node === "tuft" && data.nodes.length) {
      // The thread mass is lit as one form around its own centre.
      const c = massLight.uMassCenter.value.set(0, 0, 0);
      for (const n of data.nodes) c.add(new THREE.Vector3(n.x ?? 0, n.y ?? 0, n.z ?? 0));
      c.divideScalar(data.nodes.length);
      let reach = 30;
      for (const n of data.nodes) reach = Math.max(reach, Math.hypot((n.x ?? 0) - c.x, (n.y ?? 0) - c.y, (n.z ?? 0) - c.z) + n.r * 4);
      massLight.uMassRadius.value = reach;
    }
    lookAmbient.current?.setExtent(extent.current, floor - 18);
  }, [data.nodes, tower, spacing, look.node, fieldStyle]);

  // ---- Camera --------------------------------------------------------------
  const nodesForFit = useRef(data.nodes);
  useEffect(() => {
    nodesForFit.current = data.nodes;
  }, [data.nodes]);
  const fit = useCallback(
    (ms = 900) => {
      const g = fg.current;
      if (!g) return;
      if (!tower) {
        // Frame a sphere around every memory (its size included), so that
        // however the globe turns, no memory drifts off the edge.
        const pts = nodesForFit.current.filter((n) => n.x !== undefined);
        if (pts.length === 0) return;
        const center = new THREE.Vector3();
        for (const n of pts) center.add(new THREE.Vector3(n.x, n.y, n.z));
        center.divideScalar(pts.length);
        // Frame the whole structure too (the core's great ring).
        // How big memories are drawn compared with their simulated size.
        const drawn =
          THREE.MathUtils.clamp(2.1 - fullCountRef.current / 40, 1.2, 2) * (look.nodeScale ?? 1) * (look.node === "heat" ? 1.9 : 0.6);
        let radius = look.layout === "core" && look.ambient === "ring" ? coreRadius(fullCountRef.current) * 2.75 : look.layout === "street"
              ? 110 // a young street map stays small on its city floor instead of one giant ball
              : 20;
        for (const n of pts) {
          // Thread tufts reach well past the memory itself; keep most of them in frame.
          const reach = look.node === "tuft" ? 4 : fieldStyle ? 1.2 : 1.6;
          const d = center.distanceTo(new THREE.Vector3(n.x, n.y, n.z)) + n.r * reach * drawn;
          if (d > radius) radius = d;
        }
        const camera = g.camera() as THREE.PerspectiveCamera;
        const aspect = width / Math.max(1, height);
        const halfV = THREE.MathUtils.degToRad(camera.fov / 2);
        const halfH = Math.atan(Math.tan(halfV) * aspect);
        // A little extra room across, where the name tags sit.
        const half = Math.min(halfV * 0.94, halfH * 0.8);
        let dist = radius / Math.sin(half);
        if (fieldStyle) {
          // The field turns about its upright axis: frame the cylinder it
          // sweeps, which fills a wide or tall frame better than a sphere.
          // A lone outlying peak may poke out a little; the form fills the frame.
          const pct = (list: number[]) => {
            list.sort((a, b) => a - b);
            const q = list[Math.min(list.length - 1, Math.floor(list.length * (pts.length > 30 ? 0.9 : 1) - 1e-9))] ?? 20;
            return Math.max(20, q);
          };
          const rXZ = pct(pts.map((n) => Math.hypot((n.x ?? 0) - center.x, (n.z ?? 0) - center.z) + n.r * 0.6));
          // Up and down, the near side of the form looms larger, so the full
          // 3D reach counts there.
          const r3 = pct(pts.map((n) => Math.hypot((n.x ?? 0) - center.x, ((n.y ?? 0) - center.y) * 1.08, (n.z ?? 0) - center.z) + n.r * 0.6));
          dist = Math.max(r3 / Math.sin(halfV * 0.9), rXZ / Math.sin(halfH * 0.8));
        }
        if (look.elevation !== undefined && look.layout === "radial") {
          // A tilted map is foreshortened top to bottom, so it can come
          // closer than its bounding sphere allows and fill the frame.
          const squash = Math.max(0.5, Math.sin(look.elevation));
          dist = Math.max(radius / Math.sin(halfH * 0.86), (radius * squash) / Math.sin(halfV * 0.94));
        }
        const dir = camera.position.clone().sub(center);
        if (dir.lengthSq() < 1e-6) dir.set(0, 0, 1);
        dir.normalize();
        if (look.elevation !== undefined) {
          // Flat shapes (a galaxy, a solar system) are seen from above, at an angle.
          const az = Math.atan2(dir.x, dir.z);
          dir.set(Math.sin(az) * Math.cos(look.elevation), Math.sin(look.elevation), Math.cos(az) * Math.cos(look.elevation));
        }
        // A round window loses its corners: step back a little so the form and its names sit inside the circle.
        if (roundRef.current) dist *= 1.14;
        const cam = center.clone().addScaledVector(dir, dist);
        g.cameraPosition({ x: cam.x, y: cam.y, z: cam.z }, { x: center.x, y: center.y, z: center.z }, ms);
        return;
      }
      // Frame the whole glass box, seen from a little above: find the
      // closest camera distance at which all eight corners are on screen,
      // with room on the right for the margin notes, and centre it.
      const b = towerAmbient.current?.bounds() ?? { halfWidth: 80, halfHeight: 160 };
      const camera = g.camera() as THREE.PerspectiveCamera;
      const az = Math.atan2(camera.position.x, camera.position.z) || 0.6;
      const el = 0.2;
      const dir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
      const probe = camera.clone();
      probe.aspect = width / Math.max(1, height);
      probe.updateProjectionMatrix();
      const corners: THREE.Vector3[] = [];
      for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1])
        corners.push(new THREE.Vector3(x * b.halfWidth, y * b.halfHeight, z * b.halfWidth));
      const target = new THREE.Vector3();
      const v = new THREE.Vector3();
      const extentAt = (dist: number) => {
        probe.position.copy(target).addScaledVector(dir, dist);
        probe.lookAt(target);
        probe.updateMatrixWorld();
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const c of corners) {
          v.copy(c).project(probe);
          minX = Math.min(minX, v.x);
          maxX = Math.max(maxX, v.x);
          minY = Math.min(minY, v.y);
          maxY = Math.max(maxY, v.y);
        }
        return { minX, maxX, minY, maxY };
      };
      // The right side keeps room for the tick labels (about 70px).
      const rightLimit = 1 - (2 * 74) / Math.max(1, width);
      const fits = (dist: number) => {
        const e = extentAt(dist);
        return e.minX > -0.94 && e.maxX < rightLimit && e.minY > -0.92 && e.maxY < 0.92;
      };
      const search = () => {
        let lo = b.halfWidth * 1.2;
        let hi = b.halfHeight * 30;
        for (let i = 0; i < 28; i++) {
          const mid = (lo + hi) / 2;
          if (fits(mid)) hi = mid;
          else lo = mid;
        }
        return hi;
      };
      let dist = search();
      const e = extentAt(dist);
      const tan = Math.tan(THREE.MathUtils.degToRad(probe.fov / 2));
      // Re-centre vertically, then fit again from there.
      target.y = ((e.maxY + e.minY) / 2) * dist * tan;
      dist = search();
      const cam = target.clone().addScaledVector(dir, dist);
      g.cameraPosition({ x: cam.x, y: cam.y, z: cam.z }, { x: target.x, y: target.y, z: target.z }, ms);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tower, width, height],
  );

  useEffect(() => {
    fitRef.current = (ms?: number) => {
      fittedExtent.current = extent.current;
      fit(ms);
    };
  }, [fit]);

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
    const t = setTimeout(() => {
      fit(1000);
      // A big mind may take a while to settle; resizes re-frame from here on.
      if (fieldStyle) didFit.current = true;
    }, 900);
    return () => clearTimeout(t);
  }, [hasNodes, fit, fieldStyle]);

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
      backgroundColor={tower ? BACKGROUND : look.background}
      showNavInfo={false}
      controlType="orbit"
      extraRenderers={extraRenderers}
      rendererConfig={{ antialias: true, alpha: false, powerPreference: "high-performance" }}
      warmupTicks={warmup}
      cooldownTicks={220}
      d3VelocityDecay={0.3}
      onEngineTick={onEngineTick}
      onEngineStop={() => {
        if (!didFit.current && data.nodes.length > 0) {
          didFit.current = true;
          setWarmup(0);
          fit(1200);
        } else if (fieldStyle && data.nodes.length > 0 && performance.now() - lastTouch.current > 8000) {
          // The layout has settled into its final size: frame it again.
          fit(900);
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
