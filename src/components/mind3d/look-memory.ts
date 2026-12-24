import * as THREE from "three";
import type { MindNode } from "@/lib/mind/types";
import { lookColor, type Look } from "./looks";
import { createMemoryVisual, hitTarget, pinRing, selectionRing, type MemoryVisual } from "./memory";
import { getGlowTexture, seeded } from "./visuals";

type NodeInfo = Pick<MindNode, "id" | "label" | "summary" | "tags" | "importance" | "pinned">;

/**
 * One memory, drawn in a look's style. Whatever the style, a memory is one
 * solid thing (never a cloud of decorations that could pass for other
 * memories), it glows in the look's "in use" colour while Maverick uses it,
 * and it fades back when something else is in focus.
 */
export function createLookMemory(node: NodeInfo, radius: number, look: Look, light: boolean): MemoryVisual {
  switch (look.node) {
    case "tower":
      return createMemoryVisual(node, radius, "tower", light);
    case "glossy":
      // The original network look keeps its own studio spheres.
      return look.id === "globe" ? createMemoryVisual(node, radius, "network", light) : glossy(node, radius, look, light);
    case "soma":
      return soma(node, radius, look);
    case "star":
      return star(node, radius, look);
    case "crystal":
      return crystal(node, radius, look, light);
    case "wire":
      return wire(node, radius, look, light);
    case "ink":
      return ink(node, radius, look);
  }
}

function glowSprite(color: THREE.ColorRepresentation, size: number, opacity: number, additive = true) {
  const material = new THREE.SpriteMaterial({
    map: getGlowTexture(),
    color,
    transparent: true,
    opacity,
    depthWrite: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
  const sprite = new THREE.Sprite(material);
  sprite.scale.setScalar(size);
  sprite.raycast = () => undefined;
  return { sprite, material };
}

const pulseOf = (active: number, time: number) => (active ? 0.5 + 0.5 * Math.sin(time * 6) : 0);

/** Shared ending: selection ring, pin ring, tap target, and the in-use glow. */
function finish(group: THREE.Group, radius: number, node: NodeInfo, look: Look, ringColor: THREE.ColorRepresentation) {
  const ring = selectionRing(group, radius, ringColor);
  const pin = node.pinned ? pinRing(group, radius, ringColor) : null;
  hitTarget(group, radius);
  const glow = glowSprite(look.activeColor, radius * 5, 0, !look.lightTheme);
  group.add(glow.sprite);
  return {
    update(alpha: number, active: number, selected: boolean, time: number) {
      const pulse = pulseOf(active, time);
      const ringMaterial = ring.material as THREE.SpriteMaterial;
      ringMaterial.opacity += ((selected ? 0.9 : 0) - ringMaterial.opacity) * 0.15;
      ringMaterial.rotation = time * 0.4;
      if (pin) (pin.material as THREE.SpriteMaterial).opacity = alpha * 0.5;
      glow.material.opacity = alpha * active * (look.lightTheme ? 0.45 : 0.75 + pulse * 0.25);
      glow.sprite.scale.setScalar(radius * (4.5 + active * 1.5 + pulse * 0.6));
    },
  };
}

/** A lit, glossy sphere (helix beads, planets). */
function glossy(node: NodeInfo, radius: number, look: Look, light: boolean): MemoryVisual {
  const color = new THREE.Color(lookColor(look, node.importance));
  const group = new THREE.Group();
  const material = light
    ? new THREE.MeshStandardMaterial({ color, roughness: 0.3, metalness: 0.05 })
    : new THREE.MeshPhysicalMaterial({ color, roughness: 0.32, metalness: 0.05, clearcoat: 0.8, clearcoatRoughness: 0.14 });
  material.emissive = new THREE.Color(look.activeColor);
  material.emissiveIntensity = 0;
  group.add(new THREE.Mesh(new THREE.SphereGeometry(radius, 48, 32), material));
  // A faint rim of its own colour, so it separates from the dark.
  const rim = glowSprite(color, radius * 3.2, 0.12);
  group.add(rim.sprite);
  const end = finish(group, radius, node, look, 0xffffff);
  return {
    group,
    radius,
    facetCount: 0,
    animate({ alpha, active, selected, time }) {
      const pulse = pulseOf(active, time);
      material.transparent = alpha < 0.99;
      material.opacity = 0.2 + alpha * 0.8;
      material.emissiveIntensity = active * (0.9 + pulse * 0.5) + (selected ? 0.12 : 0);
      rim.material.opacity = alpha * 0.12;
      end.update(alpha, active, selected, time);
    },
  };
}

/** A glowing cell body: bright nucleus, translucent membrane, soft aura. */
function soma(node: NodeInfo, radius: number, look: Look): MemoryVisual {
  const color = new THREE.Color(lookColor(look, node.importance));
  const rand = seeded(node.id);
  const group = new THREE.Group();
  const aura = glowSprite(color, radius * 4.2, 0.35);
  group.add(aura.sprite);
  const membraneMaterial = new THREE.MeshBasicMaterial({
    color: color.clone().multiplyScalar(0.55),
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  // A slightly irregular body, so cells don't look machine-made.
  const geometry = new THREE.IcosahedronGeometry(radius, 3);
  const pos = geometry.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  const phase = rand() * 10;
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const n = 1 + 0.07 * Math.sin(v.x * 0.9 + phase) * Math.cos(v.y * 0.8 + phase) + 0.04 * Math.sin(v.z * 1.7);
    v.multiplyScalar(n);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geometry.computeVertexNormals();
  const membrane = new THREE.Mesh(geometry, membraneMaterial);
  group.add(membrane);
  const nucleusMaterial = new THREE.MeshBasicMaterial({ color: color.clone().lerp(new THREE.Color("#ffffff"), 0.55) });
  const nucleus = new THREE.Mesh(new THREE.SphereGeometry(radius * 0.42, 24, 16), nucleusMaterial);
  group.add(nucleus);
  const core = glowSprite("#ffffff", radius * 1.6, 0.6);
  group.add(core.sprite);
  const active = new THREE.Color(look.activeColor);
  const base = color.clone().lerp(new THREE.Color("#ffffff"), 0.55);
  const end = finish(group, radius, node, look, 0xffffff);
  return {
    group,
    radius,
    facetCount: 0,
    animate({ alpha, active: a, selected, time }) {
      const pulse = pulseOf(a, time);
      const breathe = 1 + Math.sin(time * 1.3 + phase) * 0.03;
      membrane.scale.setScalar(breathe);
      membrane.rotation.y = time * 0.15 + phase;
      membraneMaterial.opacity = alpha * (0.45 + a * 0.3);
      aura.material.opacity = alpha * (0.3 + a * 0.4);
      nucleusMaterial.color.copy(base).lerp(active, a);
      core.material.opacity = alpha * (0.5 + a * (0.4 + pulse * 0.3));
      end.update(alpha, a, selected, time);
    },
  };
}

/** A star: a hot white point inside a coloured corona, with faint spikes. */
function star(node: NodeInfo, radius: number, look: Look): MemoryVisual {
  const color = new THREE.Color(lookColor(look, node.importance));
  const rand = seeded(node.id);
  const group = new THREE.Group();
  const corona = glowSprite(color, radius * 5.5, 0.55);
  group.add(corona.sprite);
  const hot = glowSprite(color.clone().lerp(new THREE.Color("#ffffff"), 0.7), radius * 2.2, 0.95);
  group.add(hot.sprite);
  const coreMaterial = new THREE.MeshBasicMaterial({ color: color.clone().lerp(new THREE.Color("#ffffff"), 0.8) });
  group.add(new THREE.Mesh(new THREE.SphereGeometry(radius * 0.5, 20, 14), coreMaterial));
  // Diffraction spikes: a thin cross that always faces the camera.
  const spikeTex = spikeTexture();
  const spikeMaterial = new THREE.SpriteMaterial({
    map: spikeTex,
    color,
    transparent: true,
    opacity: 0.5,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    rotation: rand() * Math.PI,
  });
  const spikes = new THREE.Sprite(spikeMaterial);
  spikes.scale.setScalar(radius * 7);
  spikes.raycast = () => undefined;
  group.add(spikes);
  const active = new THREE.Color(look.activeColor);
  const twinkle = rand() * 10;
  const end = finish(group, radius, node, look, 0xffffff);
  return {
    group,
    radius,
    facetCount: 0,
    animate({ alpha, active: a, selected, time }) {
      const pulse = pulseOf(a, time);
      const tw = 0.85 + 0.15 * Math.sin(time * 2.1 + twinkle);
      corona.material.opacity = alpha * (0.45 * tw + a * 0.4);
      corona.material.color.copy(color).lerp(active, a);
      hot.material.opacity = alpha * (0.85 + a * 0.15);
      spikeMaterial.opacity = alpha * (0.35 * tw + a * (0.4 + pulse * 0.3));
      spikes.scale.setScalar(radius * (7 + a * 4));
      end.update(alpha, a, selected, time);
    },
  };
}

let spikes: THREE.Texture | null = null;
function spikeTexture() {
  if (spikes) return spikes;
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const c = size / 2;
  for (const [w, h] of [
    [size, 3],
    [3, size],
  ]) {
    const g = ctx.createRadialGradient(c, c, 0, c, c, c);
    g.addColorStop(0, "rgba(255,255,255,0.9)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(c - w / 2, c - h / 2, w, h);
  }
  spikes = new THREE.CanvasTexture(canvas);
  spikes.colorSpace = THREE.SRGBColorSpace;
  return spikes;
}

/** A faceted glass gem. */
function crystal(node: NodeInfo, radius: number, look: Look, light: boolean): MemoryVisual {
  const color = new THREE.Color(lookColor(look, node.importance));
  const rand = seeded(node.id);
  const group = new THREE.Group();
  const geometry = new THREE.OctahedronGeometry(radius * 1.15, 0);
  geometry.scale(1, 1.35, 1);
  const material = light
    ? new THREE.MeshStandardMaterial({ color, roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.85, flatShading: true })
    : new THREE.MeshPhysicalMaterial({
        color,
        roughness: 0.04,
        metalness: 0,
        transmission: 0.55,
        thickness: radius,
        ior: 1.6,
        clearcoat: 1,
        clearcoatRoughness: 0.05,
        transparent: true,
        opacity: 0.92,
        flatShading: true,
        iridescence: 0.6,
      });
  material.emissive = new THREE.Color(look.activeColor);
  material.emissiveIntensity = 0;
  const gem = new THREE.Mesh(geometry, material);
  gem.rotation.set(rand() * 0.4, rand() * Math.PI, rand() * 0.4);
  group.add(gem);
  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(geometry),
    new THREE.LineBasicMaterial({ color: color.clone().lerp(new THREE.Color("#ffffff"), 0.6), transparent: true, opacity: 0.55 }),
  );
  edges.rotation.copy(gem.rotation);
  edges.raycast = () => undefined;
  group.add(edges);
  const sparkle = glowSprite(color.clone().lerp(new THREE.Color("#ffffff"), 0.5), radius * 2.6, 0.25);
  group.add(sparkle.sprite);
  const spin = 0.15 + rand() * 0.2;
  const end = finish(group, radius * 1.1, node, look, 0xffffff);
  return {
    group,
    radius,
    facetCount: 0,
    animate({ alpha, active, selected, time }) {
      const pulse = pulseOf(active, time);
      gem.rotation.y = time * spin;
      edges.rotation.y = gem.rotation.y;
      material.opacity = 0.25 + alpha * 0.67;
      material.emissiveIntensity = active * (0.8 + pulse * 0.5) + (selected ? 0.1 : 0);
      (edges.material as THREE.LineBasicMaterial).opacity = alpha * (0.45 + active * 0.4);
      sparkle.material.opacity = alpha * (0.2 + active * 0.4);
      end.update(alpha, active, selected, time);
    },
  };
}

/** A sphere drawn only in lines of light (hologram, blueprint). */
function wire(node: NodeInfo, radius: number, look: Look, light: boolean): MemoryVisual {
  const color = new THREE.Color(lookColor(look, node.importance));
  const rand = seeded(node.id);
  const group = new THREE.Group();
  const holo = look.ambient === "holo";
  const lineMaterial = new THREE.LineBasicMaterial({
    color,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
    blending: look.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
  // Blueprint memories are drafted as latitude/longitude spheres; hologram
  // ones as geodesic meshes.
  const geometry = holo
    ? new THREE.WireframeGeometry(new THREE.IcosahedronGeometry(radius, light ? 1 : 2))
    : new THREE.EdgesGeometry(new THREE.SphereGeometry(radius, 12, 8), 1);
  const lines = new THREE.LineSegments(geometry, lineMaterial);
  lines.rotation.set(rand() * Math.PI, 0, rand() * 0.5);
  lines.raycast = () => undefined;
  group.add(lines);
  // A faint fill so it reads as a solid from any angle.
  const fillMaterial = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: holo ? 0.08 : 0.12,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: look.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
  group.add(new THREE.Mesh(new THREE.SphereGeometry(radius * 0.98, 24, 16), fillMaterial));
  // An equator ring, slightly larger, for the drafted look.
  const ringGeo = new THREE.BufferGeometry().setFromPoints(
    Array.from({ length: 65 }, (_, k) => {
      const a = (k / 64) * Math.PI * 2;
      return new THREE.Vector3(Math.cos(a) * radius * 1.25, 0, Math.sin(a) * radius * 1.25);
    }),
  );
  const ring = new THREE.Line(ringGeo, lineMaterial.clone());
  (ring.material as THREE.LineBasicMaterial).opacity = 0.4;
  ring.rotation.x = 0.35;
  ring.raycast = () => undefined;
  group.add(ring);
  const active = new THREE.Color(look.activeColor);
  const end = finish(group, radius, node, look, look.lightTheme ? 0x111111 : 0xffffff);
  return {
    group,
    radius,
    facetCount: 0,
    animate({ alpha, active: a, selected, time }) {
      lines.rotation.y = time * (holo ? 0.35 : 0.08);
      ring.rotation.y = -time * 0.2;
      const flicker = holo ? 0.92 + 0.08 * Math.sin(time * 23 + radius) : 1;
      lineMaterial.color.copy(color).lerp(active, a);
      lineMaterial.opacity = alpha * (0.7 + a * 0.3) * flicker;
      fillMaterial.color.copy(color).lerp(active, a);
      fillMaterial.opacity = alpha * ((holo ? 0.06 : 0.1) + a * 0.25);
      (ring.material as THREE.LineBasicMaterial).opacity = alpha * (0.35 + a * 0.4);
      end.update(alpha, a, selected, time);
    },
  };
}

/** A matte ink sphere with a soft cast shadow, for the paper look. */
function ink(node: NodeInfo, radius: number, look: Look): MemoryVisual {
  const color = new THREE.Color(lookColor(look, node.importance));
  const group = new THREE.Group();
  const material = new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0 });
  material.emissive = new THREE.Color(look.activeColor);
  material.emissiveIntensity = 0;
  group.add(new THREE.Mesh(new THREE.SphereGeometry(radius, 40, 28), material));
  // A pen outline that always faces the viewer.
  const outline = new THREE.Mesh(
    new THREE.SphereGeometry(radius * 1.06, 40, 28),
    new THREE.MeshBasicMaterial({ color: 0x1c1917, side: THREE.BackSide, transparent: true, opacity: 0.9 }),
  );
  outline.raycast = () => undefined;
  group.add(outline);
  const shadow = glowSprite(0x3a2f25, radius * 3.4, 0.22, false);
  shadow.sprite.renderOrder = -1;
  group.add(shadow.sprite);
  const offset = new THREE.Vector3();
  const end = finish(group, radius, node, look, 0x1c1917);
  return {
    group,
    radius,
    facetCount: 0,
    animate({ alpha, active, selected, time, toCamera }) {
      const pulse = pulseOf(active, time);
      material.transparent = alpha < 0.99;
      material.opacity = 0.15 + alpha * 0.85;
      (outline.material as THREE.MeshBasicMaterial).opacity = alpha * 0.9;
      material.emissiveIntensity = active * (0.6 + pulse * 0.4);
      offset.copy(toCamera).multiplyScalar(-radius * 1.2);
      offset.y -= radius * 0.6;
      shadow.sprite.position.copy(offset);
      shadow.material.opacity = alpha * 0.22;
      end.update(alpha, active, selected, time);
    },
  };
}
