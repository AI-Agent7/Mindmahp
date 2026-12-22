"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ForceGraph3D, { type ForceGraphMethods, type LinkObject, type NodeObject } from "react-force-graph-3d";
import * as THREE from "three";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { CSS2DObject, CSS2DRenderer } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import type { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { forceRadial } from "d3-force-3d";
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

  reconcile(graph: { nodes: MindNode[]; edges: MindEdge[] }) {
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
  label: HTMLDivElement;
  id: string;
}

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
}: {
  width: number;
  height: number;
  query: string;
  fitNonce: number;
}) {
  const { graph, selectedId, select, highlights, focusRequest } = useMind();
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
  const ambient = useRef<Ambient | null>(null);
  const didFit = useRef(false);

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
  const focusSet = useMemo(() => {
    if (!focusId) return null;
    return new Set([focusId, ...(neighbors.get(focusId) ?? [])]);
  }, [focusId, neighbors]);

  // Everything the animation loop reads, kept current without re-creating objects.
  const live = useRef({ selectedId, hoverId, focusId, focusSet, matches, highlights, count: graph.nodes.length });
  useEffect(() => {
    live.current = { selectedId, hoverId, focusId, focusSet, matches, highlights, count: graph.nodes.length };
  });

  // ---- Scene set-up: bloom, ambient globe, forces, controls ---------------
  useEffect(() => {
    const g = fg.current;
    if (!g) return;
    const scene = g.scene();
    scene.background = new THREE.Color(BACKGROUND);
    const amb = createAmbient(light);
    scene.add(amb.group);
    ambient.current = amb;

    const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), light ? 0.7 : 0.8, 0.35, 0.18);
    const composer = g.postProcessingComposer();
    composer.addPass(bloom);

    const controls = g.controls() as OrbitControls;
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.rotateSpeed = 0.55;
    controls.zoomSpeed = 0.9;
    controls.autoRotate = true;
    controls.autoRotateSpeed = 0.5;
    controls.minDistance = 20;
    controls.maxDistance = 1600;
    let resume: ReturnType<typeof setTimeout> | undefined;
    const onStart = () => {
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

    (g.d3Force("charge") as unknown as { strength: (n: number) => void } | undefined)?.strength(-180);
    // Weak springs, so the radial force wins and nodes spread over the globe.
    const linkForce = g.d3Force("link") as unknown as
      | { distance: (n: number) => typeof linkForce; strength: (n: number) => typeof linkForce }
      | undefined;
    linkForce?.distance(70);
    linkForce?.strength(0.12);

    return () => {
      clearTimeout(resume);
      controls.removeEventListener("start", onStart);
      controls.removeEventListener("end", onEnd);
      composer.removePass(bloom);
      bloom.dispose();
      scene.remove(amb.group);
    };
  }, [light]);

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
  useEffect(() => {
    const g = fg.current;
    if (!g) return;
    const radius = 34 + 20 * Math.sqrt(Math.max(1, data.nodes.length));
    g.d3Force("radial", forceRadial<GNode>(radius).strength(0.6) as never);
  }, [data.nodes.length]);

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
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const t = clock.getElapsedTime();
      if (!downgraded) {
        frames++;
        const elapsed = performance.now() - since;
        if (elapsed > 2500) {
          const fps = (frames * 1000) / elapsed;
          const renderer = fg.current?.renderer();
          if (fps < 38 && renderer && renderer.getPixelRatio() > 1) {
            renderer.setPixelRatio(1);
            downgraded = true;
          }
          frames = 0;
          since = performance.now();
          if (t > 12) downgraded = true;
        }
      }
      const now = Date.now();
      const { selectedId: sel, focusId: fid, focusSet: fs, matches: m, highlights: hls, count } = live.current;
      const camera = fg.current?.camera();
      if (camera) camPos.copy(camera.position);
      ambient.current?.tick(t);

      for (const entry of nodes.current.values()) {
        const hl = hls.get(entry.id);
        const age = hl ? (now - hl.at) / HIGHLIGHT_MS : 1;
        const active = hl && age < 1 ? 1 - age : 0;
        const dimmed = (fs && !fs.has(entry.id)) || (m && !m.has(entry.id));
        const isSel = entry.id === sel;
        const alpha = dimmed ? 0.14 : 1;
        const pulse = active ? 0.5 + 0.5 * Math.sin(t * 7) : 0;

        (entry.core.material as THREE.SpriteMaterial).opacity = alpha * (0.55 + active * 0.45);
        entry.core.scale.setScalar(entry.radius * (2.6 + active * (1.6 + pulse * 1.4) + (isSel ? 0.8 : 0)));
        (entry.hot.material as THREE.SpriteMaterial).opacity = alpha * (0.6 + active * 0.4);
        entry.shellMaterial.opacity = alpha * (0.22 + active * 0.35 + (isSel ? 0.25 : 0));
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
        const opacity = showLabel ? (isSel || entry.id === fid || active ? 1 : depth) : 0;
        const style = entry.label.style;
        const next = opacity.toFixed(2);
        if (style.opacity !== next) style.opacity = next;
        const emphasised = isSel || entry.id === fid || active > 0;
        if ((entry.label.dataset.on === "1") !== emphasised) entry.label.dataset.on = emphasised ? "1" : "0";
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
        const base = fs ? (touches ? 0.42 : 0.025) : inMatch ? 0.16 : 0.025;
        u.uOpacity.value += (base - u.uOpacity.value) * 0.12;
        u.uFlow.value = Math.max(activeS, activeT) * 0.85 + (touches ? 0.25 : 0);
      }
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  // ---- Object factories ----------------------------------------------------
  const nodeThreeObject = useCallback(
    (n: GNode) => {
      // A rebuilt node replaces its old label element.
      nodes.current.get(n.id)?.label.remove();
      const visual = createNodeVisual(n.id, n.r, kindColor(n.data), n.data.pinned, light);
      const label = document.createElement("div");
      label.className = "mind-label";
      label.textContent = n.data.label.length > 32 ? `${n.data.label.slice(0, 31)}…` : n.data.label;
      label.style.opacity = "0";
      const obj = new CSS2DObject(label);
      obj.position.set(0, -n.r * 2.3, 0);
      obj.center.set(0.5, 0);
      visual.group.add(obj);
      nodes.current.set(n.id, { ...visual, label, id: n.id });
      return visual.group;
    },
    // Rebuild every node when anything baked into its look changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [light, signature],
  );

  const linkThreeObject = useCallback(
    (l: GLink) => {
      const s = cache.get(linkEnd(l.source)!);
      const t = cache.get(linkEnd(l.target)!);
      const strands = Math.round(Math.min(64, (light ? 16 : 28) + (l.data.weight ?? 1) * (light ? 6 : 10)));
      const bundle = createLinkBundle(
        l.id,
        strands,
        s ? kindColor(s.data) : new THREE.Color("#8b7cff"),
        t ? kindColor(t.data) : new THREE.Color("#8b7cff"),
      );
      bundle.object.userData = { source: l.data.sourceId, target: l.data.targetId };
      links.current.set(l.id, bundle);
      return bundle.object;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [light, signature, cache],
  );

  // Drop entries for objects that were replaced or removed.
  useEffect(() => {
    const ids = new Set(graph.nodes.map((n) => n.id));
    for (const [id, entry] of nodes.current) {
      if (!ids.has(id) || !entry.group.parent) {
        entry.label.remove();
        nodes.current.delete(id);
      }
    }
    const edgeIds = new Set(graph.edges.map((e) => e.id));
    for (const [id, bundle] of links.current) if (!edgeIds.has(id) || !bundle.object.parent) links.current.delete(id);
  }, [graph, signature]);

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
      bundle.update(startV.current, endV.current, (s?.r ?? 4) * 0.9, (t?.r ?? 4) * 0.9);
      return true;
    },
    [cache],
  );

  // Globe follows the extent of the map.
  const onEngineTick = useCallback(() => {
    let max = 0;
    for (const n of data.nodes) {
      const d = Math.hypot(n.x ?? 0, n.y ?? 0, n.z ?? 0) + n.r * 3;
      if (d > max) max = d;
    }
    ambient.current?.setRadius(Math.max(70, max * 1.12));
  }, [data.nodes]);

  // ---- Camera --------------------------------------------------------------
  const fit = useCallback((ms = 900) => {
    fg.current?.zoomToFit(ms, 30);
  }, []);

  useEffect(() => {
    if (fitNonce) fit();
  }, [fitNonce, fit]);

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
    const dir = pos.lengthSq() > 1 ? pos.clone().normalize() : new THREE.Vector3(0, 0, 1);
    const distance = 230 + node.r * 12;
    const cam = pos.clone().addScaledVector(dir, distance);
    // On wide screens the inspector covers the right side: aim a little right
    // of the node so it sits in the visible part.
    const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), dir).normalize();
    const look = width > 640 ? pos.clone().addScaledVector(right, distance * 0.28) : pos;
    if (width > 640) cam.addScaledVector(right, distance * 0.28);
    g.cameraPosition({ x: cam.x, y: cam.y, z: cam.z }, { x: look.x, y: look.y, z: look.z }, 900);
    // Only when a focus is requested, not on resize.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequest, cache]);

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
      onNodeClick={(n) => select(n.id as string)}
      onBackgroundClick={() => select(null)}
      enableNodeDrag={!light}
      linkThreeObject={linkThreeObject}
      linkThreeObjectExtend={false}
      linkPositionUpdate={linkPositionUpdate as never}
      linkLabel={(l) => l.data.relation.replace(/_/g, " ")}
      linkHoverPrecision={2}
    />
  );
}
