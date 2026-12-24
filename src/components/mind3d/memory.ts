import * as THREE from "three";
import type { MindNode } from "@/lib/mind/types";
import { createBodyMaterial, createWireMaterial } from "./materials";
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




export function selectionRing(group: THREE.Group, radius: number, color: THREE.ColorRepresentation) {
  const ring = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: getRingTexture(false), color, transparent: true, opacity: 0, depthWrite: false }),
  );
  ring.scale.setScalar(radius * 3.2);
  ring.renderOrder = 3;
  group.add(ring);
  return ring;
}

export function pinRing(group: THREE.Group, radius: number, color: THREE.ColorRepresentation) {
  const pin = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: getRingTexture(true), color, transparent: true, opacity: 0.5, depthWrite: false }),
  );
  pin.scale.setScalar(radius * 2.6);
  group.add(pin);
  return pin;
}

/** Invisible, generous tap target. */
export function hitTarget(group: THREE.Group, radius: number) {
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

  // Nothing orbits a memory that could be mistaken for another memory.
  const facets = { count: 0, update: (alpha: number, wordsOn: number, active: number) => void [alpha, wordsOn, active] };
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
      bodyMaterial.uniforms.uGlow.value = active * (0.7 + pulse * 0.5) + (selected ? 0.25 : 0);
      wireMaterial.uniforms.uOpacity.value = alpha * (0.5 + active * 0.4 + (selected || focused ? 0.3 : 0));
      orbitMaterial.uniforms.uOpacity.value = alpha * (0.16 + active * 0.3 + (selected ? 0.2 : 0));
      haloMaterial.opacity = alpha * (0.14 + active * (0.6 + pulse * 0.25) + (selected ? 0.12 : 0));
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
  // In use, the memory itself lights up warm gold, with a glow around it.
  material.emissive = new THREE.Color("#ffb14a");
  material.emissiveIntensity = 0;
  const sphere = new THREE.Mesh(new THREE.SphereGeometry(radius, 48, 32), material);
  group.add(sphere);
  const glowMaterial = new THREE.SpriteMaterial({
    map: getGlowTexture(),
    color: 0xffc46b,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const glow = new THREE.Sprite(glowMaterial);
  glow.scale.setScalar(radius * 5.5);
  glow.raycast = () => undefined;
  group.add(glow);

  const facets = { count: 0, update: (alpha: number, wordsOn: number, active: number) => void [alpha, wordsOn, active] };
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
      material.emissiveIntensity = active * (0.9 + pulse * 0.5) + (selected ? 0.12 : 0);
      glowMaterial.opacity = alpha * active * (0.75 + pulse * 0.25);
      glow.scale.setScalar(radius * (4.5 + active * 1.5 + pulse * 0.6));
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
