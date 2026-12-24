import * as THREE from "three";
import { CSS2DObject } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import type { MindNode } from "@/lib/mind/types";
import {
  createBodyMaterial,
  createDotMaterial,
  createHairMaterial,
  createWireMaterial,
  trackDots,
} from "./materials";
import { getGlowTexture, getRingTexture, seeded } from "./visuals";

/**
 * How one memory is drawn, in either style.
 *
 * - "tower": a shaded ball wrapped in a fine geodesic wireframe, coloured by
 *   importance (yellow, cream, red), after the glass-box reference.
 * - "network": a glossy, properly lit sphere in coral or ivory, after the lit
 *   network reference.
 *
 * Around each memory float its facets: the tags and key words it actually
 * holds, as small dots joined to it by hair-fine lines. They are the detail
 * inside a memory, so a map with only a few memories still has depth, and
 * every line on screen leads to something real. Their words appear as you
 * come close or open the memory.
 */

export type MapStyle = "tower" | "network";

export interface AnimState {
  time: number;
  /** 1 normal, lower when something else is in focus. */
  alpha: number;
  /** 0..1, how recently the bot used it. */
  active: number;
  selected: boolean;
  focused: boolean;
  /** 0 far … 1 close, from the camera distance. */
  closeness: number;
  /** World-space direction from the memory to the camera (normalised). */
  toCamera: THREE.Vector3;
}

export interface MemoryVisual {
  group: THREE.Group;
  radius: number;
  facetCount: number;
  animate(s: AnimState): void;
}

/** Importance 1 … 5 → tower colour (yellow at the bottom, red at the top). */
export const TOWER_COLORS = ["#d8cf7a", "#ece3c6", "#f1d2b0", "#e58a6a", "#dd4a3c"] as const;
/** Importance 1 … 5 → network colour (sand, rose, ivory, coral, deep coral). */
export const NETWORK_COLORS = ["#c4b6a4", "#e0ab9f", "#e6dccd", "#ec6d61", "#d9433d"] as const;

const pick = (list: readonly string[], importance: number) =>
  new THREE.Color(list[THREE.MathUtils.clamp(Math.round(importance), 1, 5) - 1]);
export const memoryColor = (style: MapStyle, importance: number) =>
  pick(style === "tower" ? TOWER_COLORS : NETWORK_COLORS, importance);

const STOP = new Set(
  `about above after again against also although always among another because been before being below between both
   could does doing during each either every from have having here into itself just like more most much must never
   other otherwise ours over really same should since some such than that their theirs them then there these they
   this those though through under until upon very want wants were what when where which while whom whose will with
   within without would your yours user users actually clear clarified start right enjoys prefers strongly dislikes
   likes loves going featuring being built working adding called own its`.split(/\s+/),
);

/** The tags and key words a memory holds, most telling first, without repeats. */
export function facetWords(node: Pick<MindNode, "label" | "summary" | "tags">, max: number) {
  const seen = new Set(node.label.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
  const out: string[] = [];
  const push = (raw: string) => {
    const w = raw.replace(/^name:/, "").replace(/[-_]+/g, " ").trim().toLowerCase();
    if (w.length < 3 || seen.has(w) || out.length >= max) return;
    seen.add(w);
    out.push(w);
  };
  for (const tag of node.tags) push(tag);
  for (const word of node.summary.toLowerCase().split(/[^a-z0-9'-]+/)) {
    if (word.length >= 5 && !STOP.has(word) && !/^\d+$/.test(word)) push(word);
  }
  return out;
}

interface Facet {
  el: HTMLDivElement;
  obj: CSS2DObject;
}

/** Facet dots, their hair lines and their (mostly hidden) word labels. */
function createFacets(
  group: THREE.Group,
  node: Pick<MindNode, "id" | "label" | "summary" | "tags">,
  radius: number,
  style: MapStyle,
  color: THREE.Color,
  light: boolean,
) {
  const words = facetWords(node, style === "network" ? (light ? 8 : 12) : light ? 6 : 8);
  const rand = seeded(`${node.id}:facets`);
  const dots: number[] = [];
  const sizes: number[] = [];
  const lines: number[] = [];
  const facets: Facet[] = [];
  const dir = new THREE.Vector3();
  words.forEach((word, i) => {
    // Spread the facets around the memory, a little more above than below.
    const u = (i + 0.5) / words.length;
    const phi = i * 2.399963 + rand() * 0.6;
    const y = THREE.MathUtils.lerp(0.75, -0.55, u);
    const s = Math.sqrt(1 - y * y);
    dir.set(Math.cos(phi) * s, y, Math.sin(phi) * s).normalize();
    const dist = radius * (1.9 + rand() * 1.1);
    const p = dir.clone().multiplyScalar(dist);
    dots.push(p.x, p.y, p.z);
    sizes.push(0.8 + rand() * 0.6);
    const a = dir.clone().multiplyScalar(radius * 1.02);
    // A slight bend, so the hairs read as drawn rather than ruled.
    const steps = 6;
    const bend = new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).multiplyScalar(radius * 0.25);
    let prev = a.clone();
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      const q = a.clone().lerp(p, t).addScaledVector(bend, Math.sin(Math.PI * t));
      lines.push(prev.x, prev.y, prev.z, q.x, q.y, q.z);
      prev = q;
    }
    const el = document.createElement("div");
    el.className = "mind-facet";
    el.dataset.style = style;
    el.textContent = word;
    el.style.opacity = "0";
    const obj = new CSS2DObject(el);
    obj.position.copy(p);
    obj.center.set(p.x >= 0 ? -0.15 : 1.15, 0.5);
    group.add(obj);
    facets.push({ el, obj });
  });

  const hairColor = style === "tower" ? color.clone().lerp(new THREE.Color("#ffffff"), 0.25) : new THREE.Color("#f2e6dc");
  const hairMaterial = createHairMaterial(hairColor, 0.3, style === "tower");
  const lineGeometry = new THREE.BufferGeometry();
  lineGeometry.setAttribute("position", new THREE.Float32BufferAttribute(lines, 3));
  const hair = new THREE.LineSegments(lineGeometry, hairMaterial);
  hair.raycast = () => undefined;
  group.add(hair);

  // Tower: fine glowing dots. Network: small glossy beads, lit like the memories.
  let setDotOpacity: (o: number) => void;
  if (style === "tower") {
    const dotGeometry = new THREE.BufferGeometry();
    dotGeometry.setAttribute("position", new THREE.Float32BufferAttribute(dots, 3));
    dotGeometry.setAttribute("size", new THREE.Float32BufferAttribute(sizes, 1));
    const dotMaterial = trackDots(
      createDotMaterial({ color: color.clone().lerp(new THREE.Color("#fff6e8"), 0.3), size: 3, opacity: 0.9 }),
    );
    const points = new THREE.Points(dotGeometry, dotMaterial);
    points.raycast = () => undefined;
    group.add(points);
    setDotOpacity = (o) => (dotMaterial.uniforms.uOpacity.value = o);
  } else {
    const beadMaterial = new THREE.MeshStandardMaterial({
      color: color.clone().lerp(new THREE.Color("#efe6da"), 0.55),
      roughness: 0.35,
      metalness: 0,
      transparent: true,
    });
    const beads = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 16, 12), beadMaterial, Math.max(1, words.length));
    const m = new THREE.Matrix4();
    for (let i = 0; i < words.length; i++) {
      const s = radius * 0.2 * sizes[i];
      m.makeScale(s, s, s).setPosition(dots[i * 3], dots[i * 3 + 1], dots[i * 3 + 2]);
      beads.setMatrixAt(i, m);
    }
    beads.count = words.length;
    beads.raycast = () => undefined;
    group.add(beads);
    setDotOpacity = (o) => (beadMaterial.opacity = Math.min(1, o));
  }

  return {
    count: words.length,
    update(alpha: number, wordsOn: number, active: number) {
      hairMaterial.opacity = alpha * (0.22 + active * 0.4 + wordsOn * 0.25);
      setDotOpacity(alpha * (0.7 + active * 0.3));
      const next = (alpha * wordsOn).toFixed(2);
      for (const f of facets) if (f.el.style.opacity !== next) f.el.style.opacity = next;
    },
  };
}

function selectionRing(group: THREE.Group, radius: number, color: THREE.ColorRepresentation) {
  const ring = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: getRingTexture(false), color, transparent: true, opacity: 0, depthWrite: false }),
  );
  ring.scale.setScalar(radius * 3.2);
  ring.renderOrder = 3;
  group.add(ring);
  return ring;
}

function pinRing(group: THREE.Group, radius: number, color: THREE.ColorRepresentation) {
  const pin = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: getRingTexture(true), color, transparent: true, opacity: 0.5, depthWrite: false }),
  );
  pin.scale.setScalar(radius * 2.6);
  group.add(pin);
  return pin;
}

/** Invisible, generous tap target. */
function hitTarget(group: THREE.Group, radius: number) {
  const hit = new THREE.Mesh(
    new THREE.SphereGeometry(Math.max(radius * 1.7, 8), 10, 8),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
  );
  group.add(hit);
}

export function createMemoryVisual(
  node: Pick<MindNode, "id" | "label" | "summary" | "tags" | "importance" | "pinned">,
  radius: number,
  style: MapStyle,
  light: boolean,
): MemoryVisual {
  return style === "tower" ? towerMemory(node, radius, light) : networkMemory(node, radius, light);
}

function towerMemory(
  node: Pick<MindNode, "id" | "label" | "summary" | "tags" | "importance" | "pinned">,
  radius: number,
  light: boolean,
): MemoryVisual {
  const rand = seeded(node.id);
  // Pale layers are toned down so they read as cream, not white glare.
  const color = memoryColor("tower", node.importance).multiplyScalar(node.importance <= 3 ? 0.82 : 1);
  const group = new THREE.Group();

  // A faint halo, so each memory sits in a little light of its own.
  const haloMaterial = new THREE.SpriteMaterial({
    map: getGlowTexture(),
    color: color.clone().multiplyScalar(0.55),
    transparent: true,
    opacity: 0.18,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const halo = new THREE.Sprite(haloMaterial);
  halo.scale.setScalar(radius * 4);
  group.add(halo);

  const bodyMaterial = createBodyMaterial(color);
  const body = new THREE.Mesh(new THREE.SphereGeometry(radius * 0.97, 40, 28), bodyMaterial);
  body.renderOrder = 1;
  group.add(body);

  // Geodesic mesh: fine triangles all over, crisp at the front.
  const wireMaterial = createWireMaterial(color, 0.6);
  const wire = new THREE.LineSegments(
    new THREE.WireframeGeometry(new THREE.IcosahedronGeometry(radius, light ? 2 : 3)),
    wireMaterial,
  );
  wire.renderOrder = 2;
  wire.rotation.set(rand() * Math.PI, rand() * Math.PI, 0);
  wire.raycast = () => undefined;
  group.add(wire);

  // A few latitude rings around the outside, slightly larger, slowly turning.
  const orbitMaterial = createWireMaterial(color, 0.28);
  const orbitPoints: number[] = [];
  for (let r = 0; r < 3; r++) {
    const tilt = new THREE.Euler(rand() * Math.PI, rand() * Math.PI, 0);
    const rr = radius * (1.22 + r * 0.12);
    let prev: THREE.Vector3 | null = null;
    for (let k = 0; k <= 72; k++) {
      const a = (k / 72) * Math.PI * 2;
      const p = new THREE.Vector3(Math.cos(a) * rr, 0, Math.sin(a) * rr).applyEuler(tilt);
      if (prev) orbitPoints.push(prev.x, prev.y, prev.z, p.x, p.y, p.z);
      prev = p;
    }
  }
  const orbitGeometry = new THREE.BufferGeometry();
  orbitGeometry.setAttribute("position", new THREE.Float32BufferAttribute(orbitPoints, 3));
  const orbits = new THREE.LineSegments(orbitGeometry, orbitMaterial);
  orbits.raycast = () => undefined;
  group.add(orbits);

  const facets = createFacets(group, node, radius, "tower", color, light);
  const ring = selectionRing(group, radius, 0xfff1dc);
  const pin = node.pinned ? pinRing(group, radius, 0xfff1dc) : null;
  hitTarget(group, radius);

  return {
    group,
    radius,
    facetCount: facets.count,
    animate(s) {
      const { alpha, active, selected, focused, time } = s;
      const pulse = active ? 0.5 + 0.5 * Math.sin(time * 6) : 0;
      bodyMaterial.uniforms.uOpacity.value = 0.25 + alpha * 0.75;
      bodyMaterial.uniforms.uGlow.value = active * (0.4 + pulse * 0.4) + (selected ? 0.25 : 0);
      wireMaterial.uniforms.uOpacity.value = alpha * (0.5 + active * 0.4 + (selected || focused ? 0.3 : 0));
      orbitMaterial.uniforms.uOpacity.value = alpha * (0.16 + active * 0.3 + (selected ? 0.2 : 0));
      haloMaterial.opacity = alpha * (0.14 + active * (0.35 + pulse * 0.2) + (selected ? 0.12 : 0));
      halo.scale.setScalar(radius * (4 + active * 2));
      wire.rotation.y = time * 0.12 + radius;
      orbits.rotation.y = -time * 0.18;
      orbits.rotation.x = time * 0.05;
      const ringMaterial = ring.material as THREE.SpriteMaterial;
      ringMaterial.opacity += ((selected ? 0.9 : 0) - ringMaterial.opacity) * 0.15;
      ringMaterial.rotation = time * 0.4;
      if (pin) (pin.material as THREE.SpriteMaterial).opacity = alpha * 0.5;
      const wordsOn = selected || focused ? 1 : THREE.MathUtils.smoothstep(s.closeness, 0.55, 0.85);
      facets.update(alpha, wordsOn, active);
    },
  };
}

function networkMemory(
  node: Pick<MindNode, "id" | "label" | "summary" | "tags" | "importance" | "pinned">,
  radius: number,
  light: boolean,
): MemoryVisual {
  const color = memoryColor("network", node.importance);
  const group = new THREE.Group();

  // A soft shadow cast behind the sphere, away from the key light.
  const shadowMaterial = new THREE.SpriteMaterial({
    map: getGlowTexture(),
    color: 0x000000,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
  });
  const shadow = new THREE.Sprite(shadowMaterial);
  shadow.scale.setScalar(radius * 4.2);
  shadow.renderOrder = -1;
  group.add(shadow);

  const material = light
    ? new THREE.MeshStandardMaterial({ color, roughness: 0.34, metalness: 0 })
    : new THREE.MeshPhysicalMaterial({
        color,
        roughness: 0.38,
        metalness: 0,
        clearcoat: 0.7,
        clearcoatRoughness: 0.16,
      });
  const emissive = color.clone().multiplyScalar(0.6);
  material.emissive = emissive;
  material.emissiveIntensity = 0;
  const sphere = new THREE.Mesh(new THREE.SphereGeometry(radius, 48, 32), material);
  group.add(sphere);

  const facets = createFacets(group, node, radius, "network", color, light);
  const ring = selectionRing(group, radius, 0xffffff);
  const pin = node.pinned ? pinRing(group, radius, 0xf3e7da) : null;
  hitTarget(group, radius);

  const offset = new THREE.Vector3();
  return {
    group,
    radius,
    facetCount: facets.count,
    animate(s) {
      const { alpha, active, selected, focused, time } = s;
      const pulse = active ? 0.5 + 0.5 * Math.sin(time * 6) : 0;
      material.transparent = alpha < 0.99;
      material.opacity = 0.2 + alpha * 0.8;
      material.emissiveIntensity = active * (0.35 + pulse * 0.4) + (selected ? 0.12 : 0);
      // The shadow sits behind the sphere as seen from the camera, nudged down.
      offset.copy(s.toCamera).multiplyScalar(-radius * 1.4);
      offset.y -= radius * 0.45;
      shadow.position.copy(offset);
      shadowMaterial.opacity = alpha * 0.7;
      const ringMaterial = ring.material as THREE.SpriteMaterial;
      ringMaterial.opacity += ((selected ? 0.85 : 0) - ringMaterial.opacity) * 0.15;
      ringMaterial.rotation = time * 0.4;
      if (pin) (pin.material as THREE.SpriteMaterial).opacity = alpha * 0.5;
      const wordsOn = selected || focused ? 1 : THREE.MathUtils.smoothstep(s.closeness, 0.55, 0.85);
      facets.update(alpha, wordsOn, active);
    },
  };
}
