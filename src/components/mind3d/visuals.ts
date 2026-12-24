import * as THREE from "three";
import { createDotMaterial, trackDots, type DotMaterial } from "./materials";

/**
 * Three.js building blocks for the 3D mindmap. Everything glows with additive
 * blending and is meant to be rendered through a bloom pass on near-black.
 */

/** Small, deterministic PRNG so a node or link always looks the same. */
export function seeded(key: string) {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  let s = h >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomUnit(rand: () => number, out = new THREE.Vector3()) {
  const u = rand() * 2 - 1;
  const phi = rand() * Math.PI * 2;
  const s = Math.sqrt(1 - u * u);
  return out.set(s * Math.cos(phi), u, s * Math.sin(phi));
}

let glowTexture: THREE.Texture | null = null;
/** Soft radial glow used for node cores. */
export function getGlowTexture() {
  if (glowTexture) return glowTexture;
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.18, "rgba(255,255,255,0.85)");
  g.addColorStop(0.42, "rgba(255,255,255,0.22)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  glowTexture = new THREE.CanvasTexture(canvas);
  glowTexture.colorSpace = THREE.SRGBColorSpace;
  return glowTexture;
}

const ringTextures = new Map<string, THREE.Texture>();
/** Thin ring (solid or dotted) used for the selected and pinned markers. */
export function getRingTexture(dotted: boolean) {
  const key = dotted ? "dotted" : "solid";
  const hit = ringTextures.get(key);
  if (hit) return hit;
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.strokeStyle = "white";
  ctx.lineWidth = dotted ? 5 : 6;
  if (dotted) ctx.setLineDash([6, 12]);
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2 - 8, 0, Math.PI * 2);
  ctx.stroke();
  if (!dotted) {
    // Corner ticks, like a measurement reticle.
    ctx.setLineDash([]);
    ctx.lineWidth = 4;
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + Math.PI / 4;
      const r1 = size / 2 - 2;
      const r2 = size / 2 - 26;
      ctx.beginPath();
      ctx.moveTo(size / 2 + Math.cos(a) * r1, size / 2 + Math.sin(a) * r1);
      ctx.lineTo(size / 2 + Math.cos(a) * r2, size / 2 + Math.sin(a) * r2);
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  ringTextures.set(key, tex);
  return tex;
}

// ---------------------------------------------------------------------------
// Fibres: the lines of links and node spikes share one shader. Each vertex
// carries `t` (0..1 along its strand) and a per-strand seed, so light can flow
// along a strand when the memory is being used.

const fibreVertex = /* glsl */ `
  attribute vec3 color;
  attribute float t;
  attribute float seed;
  varying vec3 vColor;
  varying float vT;
  varying float vSeed;
  #include <fog_pars_vertex>
  void main() {
    vColor = color;
    vT = t;
    vSeed = seed;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;

const fibreFragment = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uFlow;
  uniform float uFade;
  uniform float uGrow;
  varying vec3 vColor;
  varying float vT;
  varying float vSeed;
  #include <fog_pars_fragment>
  void main() {
    float shimmer = 0.6 + 0.4 * sin(vSeed * 41.0 + uTime * (0.4 + vSeed * 0.6));
    float fade = mix(1.0, 1.0 - vT, uFade);
    float pulse = pow(0.5 + 0.5 * sin(vT * 9.0 - uTime * 3.2 + vSeed * 6.2831), 10.0);
    // While a link is being drawn, only the part up to uGrow shows, with a
    // bright head at the drawing front.
    if (vT > uGrow) discard;
    float head = uGrow < 0.999 ? smoothstep(0.12, 0.0, uGrow - vT) : 0.0;
    float a = uOpacity * shimmer * fade + uFlow * pulse * fade + head * 0.9;
    gl_FragColor = vec4(vColor * (1.0 + uFlow * pulse * 1.5 + head * 1.2), a);
    #include <fog_fragment>
  }
`;

export function createFibreMaterial(opacity: number, fade = 0, additive = true) {
  return new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uTime: { value: 0 },
        uOpacity: { value: opacity },
        uFlow: { value: 0 },
        uFade: { value: fade },
        uGrow: { value: 1 },
      },
    ]),
    vertexShader: fibreVertex,
    fragmentShader: fibreFragment,
    transparent: true,
    depthWrite: false,
    fog: true,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
}

export type FibreMaterial = ReturnType<typeof createFibreMaterial>;

// ---------------------------------------------------------------------------
// Link bundles

const SEGMENTS = 18;

interface Strand {
  startOffset: THREE.Vector3;
  endOffset: THREE.Vector3;
  bow: THREE.Vector3;
  pull: number;
}

export interface LinkBundle {
  /** Group holding the fibres, the travelling beads and a tap target. */
  object: THREE.Group;
  material: FibreMaterial;
  beadMaterial: DotMaterial;
  update(start: THREE.Vector3, end: THREE.Vector3, sourceR: number, targetR: number): void;
  /** Moves the beads along the link; `grow` (0..1) is how much is drawn. */
  tick(time: number, grow: number): void;
  /** Midpoint of the link's centre curve, in the link's space. */
  midpoint(out: THREE.Vector3): THREE.Vector3;
}

/**
 * A link drawn as a bundle of fine, slightly different curved fibres whose
 * colour runs from the source node's colour to the target's.
 */
export function createLinkBundle(
  id: string,
  strands: number,
  from: THREE.Color,
  to: THREE.Color,
  style: "globe" | "tower" | "network" = "globe",
): LinkBundle {
  const rand = seeded(id);
  const tower = style === "tower";
  const network = style === "network";
  const list: Strand[] = Array.from({ length: strands }, () => {
    const bow = tower
      ? // Hanging threads: a little sideways drift and a sag under gravity.
        randomUnit(rand).multiplyScalar(0.02 + rand() * 0.06).setY(-(0.08 + rand() * 0.22))
      : network
        ? // Taut threads, fanning out where they meet a memory.
          randomUnit(rand).multiplyScalar(0.005 + rand() * 0.035)
        : randomUnit(rand).multiplyScalar(0.04 + rand() * 0.2);
    return {
      startOffset: randomUnit(rand).multiplyScalar(0.35 + rand() * 0.65),
      endOffset: randomUnit(rand).multiplyScalar(0.35 + rand() * 0.65),
      bow,
      // How far the midpoint is drawn toward the globe's centre: dense core.
      pull: tower || network ? 0 : 0.1 + rand() * 0.3,
    };
  });

  const vertexCount = strands * SEGMENTS * 2;
  const positions = new Float32Array(vertexCount * 3);
  const colors = new Float32Array(vertexCount * 3);
  const ts = new Float32Array(vertexCount);
  const seeds = new Float32Array(vertexCount);
  const c = new THREE.Color();
  let v = 0;
  for (let s = 0; s < strands; s++) {
    const seed = rand();
    // Vary each strand's hue a little, like painted threads.
    const tint = tower
      ? new THREE.Color("#d9c75a")
      : network
        ? new THREE.Color(rand() < 0.62 ? "#e0564e" : "#efe6dc")
        : new THREE.Color().setHSL(rand(), 0.6, 0.6);
    for (let k = 0; k < SEGMENTS; k++) {
      for (const tt of [k / SEGMENTS, (k + 1) / SEGMENTS]) {
        // Tower threads turn yellow toward their middle, like the reference;
        // network threads are each red or white, like drawn string.
        const mix = tower ? 0.55 * Math.sin(Math.PI * tt) : network ? 0.85 : 0.16;
        c.copy(from).lerp(to, tt).lerp(tint, mix);
        colors.set([c.r, c.g, c.b], v * 3);
        ts[v] = tt;
        seeds[v] = seed;
        v++;
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute("t", new THREE.BufferAttribute(ts, 1));
  geometry.setAttribute("seed", new THREE.BufferAttribute(seeds, 1));
  const material = createFibreMaterial(0.12, 0, !network);
  const lines = new THREE.LineSegments(geometry, material);
  lines.frustumCulled = false;
  lines.renderOrder = 1;
  // Fibres are drawn, not tapped: the tap target below is far easier to hit.
  lines.raycast = () => undefined;
  const object = new THREE.Group();
  object.add(lines);

  // Beads of light that travel along the link: what passes between the two
  // memories. Their count follows the link's strength.
  const beadCount = Math.max(1, Math.min(3, Math.round(strands / 18)));
  const beadPositions = new Float32Array(beadCount * 3);
  const beadGeometry = new THREE.BufferGeometry();
  beadGeometry.setAttribute("position", new THREE.BufferAttribute(beadPositions, 3).setUsage(THREE.DynamicDrawUsage));
  const beadColor = from.clone().lerp(to, 0.5).lerp(new THREE.Color(0xffffff), 0.35);
  const beadMaterial = trackDots(
    createDotMaterial({ color: network ? "#fff4ea" : beadColor, size: 3, opacity: 0.6 }),
  );
  const beads = new THREE.Points(beadGeometry, beadMaterial);
  beads.frustumCulled = false;
  beads.raycast = () => undefined;
  object.add(beads);
  const beadPhase = Array.from({ length: beadCount }, (_, i) => i / beadCount + rand() * 0.15);
  const beadSpeed = 0.07 + rand() * 0.05;

  // Generous invisible tap target along the middle of the link.
  const hit = new THREE.Mesh(
    new THREE.CylinderGeometry(1, 1, 1, 6, 1, true),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }),
  );
  object.add(hit);
  const c0 = new THREE.Vector3();
  const c1 = new THREE.Vector3();
  const c2 = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);

  const p0 = new THREE.Vector3();
  const p1 = new THREE.Vector3();
  const p2 = new THREE.Vector3();
  const mid = new THREE.Vector3();
  const pt = new THREE.Vector3();
  const prev = new THREE.Vector3();

  const bez = (t: number, out: THREE.Vector3) => {
    const u = 1 - t;
    return out
      .copy(p0)
      .multiplyScalar(u * u)
      .addScaledVector(p1, 2 * u * t)
      .addScaledVector(p2, t * t);
  };

  const centre = (t: number, out: THREE.Vector3) => {
    const u = 1 - t;
    return out
      .copy(c0)
      .multiplyScalar(u * u)
      .addScaledVector(c1, 2 * u * t)
      .addScaledVector(c2, t * t);
  };

  return {
    object,
    material,
    beadMaterial,
    midpoint: (out) => centre(0.5, out),
    tick(time, grow) {
      for (let b = 0; b < beadCount; b++) {
        const t = (beadPhase[b] + time * beadSpeed) % 1;
        // Beads only travel over the part of the link that is drawn.
        centre(t * grow, pt);
        beadPositions[b * 3] = pt.x;
        beadPositions[b * 3 + 1] = pt.y;
        beadPositions[b * 3 + 2] = pt.z;
      }
      beadGeometry.attributes.position.needsUpdate = true;
    },
    update(start, end, sourceR, targetR) {
      const len = start.distanceTo(end);
      // The centre curve the beads and the tap target follow.
      c0.copy(start);
      c2.copy(end);
      c1.copy(start).add(end).multiplyScalar(0.5);
      if (tower) c1.y -= len * 0.18;
      else if (!network) c1.multiplyScalar(0.8);
      const a = centre(0.3, mid);
      const b = centre(0.7, prev);
      hit.position.copy(a).add(b).multiplyScalar(0.5);
      hit.scale.set(Math.max(4, len * 0.03), Math.max(1, a.distanceTo(b)), Math.max(4, len * 0.03));
      hit.quaternion.setFromUnitVectors(up, prev.clone().sub(mid).normalize());
      let i = 0;
      for (const strand of list) {
        p0.copy(start).addScaledVector(strand.startOffset, sourceR);
        p2.copy(end).addScaledVector(strand.endOffset, targetR);
        mid.copy(p0).add(p2).multiplyScalar(0.5);
        p1.copy(mid).multiplyScalar(1 - strand.pull).addScaledVector(strand.bow, len);
        bez(0, prev);
        for (let k = 1; k <= SEGMENTS; k++) {
          bez(k / SEGMENTS, pt);
          positions[i++] = prev.x;
          positions[i++] = prev.y;
          positions[i++] = prev.z;
          positions[i++] = pt.x;
          positions[i++] = pt.y;
          positions[i++] = pt.z;
          prev.copy(pt);
        }
      }
      geometry.attributes.position.needsUpdate = true;
    },
  };
}
