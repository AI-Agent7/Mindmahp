import * as THREE from "three";
import { forceX, forceY, forceZ } from "d3-force-3d";
import type { LookLayout } from "./looks";
import { seeded } from "./visuals";

/**
 * The shapes a mind can take. Each is a set of gentle forces on top of the
 * usual ones (memories repel, links pull), so linked memories still find
 * each other and nothing ever overlaps; the shape only guides where they sit.
 */

export interface LayoutNode {
  id: string;
  r: number;
  x?: number;
  y?: number;
  z?: number;
  vx?: number;
  vy?: number;
  vz?: number;
  data: { importance: number };
}

export interface LayoutContext {
  /** Memories on the whole map (for sizing, so playback grows in place). */
  count: number;
  /** Position in the order memories were made (0 = oldest). */
  order(id: string): number;
  /** Steps from the most connected memory (tree). */
  depth(id: string): number;
  /** Portrait screen. */
  portrait: boolean;
  /** Topic of a memory (topics layout): its index, the number of topics, and its share of all memories. */
  topic?(id: string): { index: number; count: number; share: number };
}

type ForceSetter = (name: string, force: unknown) => void;

/** A force that nudges each memory toward a target point of its own. */
function toward<N extends LayoutNode>(target: (n: N) => THREE.Vector3 | null, strength: number, axes = [1, 1, 1]) {
  let list: N[] = [];
  const force = (alpha: number) => {
    for (const n of list) {
      const t = target(n);
      if (!t) continue;
      const k = strength * alpha;
      n.vx = (n.vx ?? 0) + (t.x - (n.x ?? 0)) * k * axes[0];
      n.vy = (n.vy ?? 0) + (t.y - (n.y ?? 0)) * k * axes[1];
      n.vz = (n.vz ?? 0) + (t.z - (n.z ?? 0)) * k * axes[2];
    }
  };
  force.initialize = (nodes: N[]) => {
    list = nodes;
  };
  return force;
}

/** A force that pushes each memory to a given distance from a centre. */
function radial<N extends LayoutNode>(
  radius: (n: N) => number,
  center: (n: N) => THREE.Vector3,
  scale: THREE.Vector3,
  strength: number,
) {
  let list: N[] = [];
  const q = new THREE.Vector3();
  const force = (alpha: number) => {
    for (const n of list) {
      const c = center(n);
      q.set(((n.x ?? 0) - c.x) / scale.x, ((n.y ?? 0) - c.y) / scale.y, ((n.z ?? 0) - c.z) / scale.z);
      const d = q.length() || 0.001;
      const k = ((radius(n) - d) / d) * strength * alpha;
      n.vx = (n.vx ?? 0) + q.x * scale.x * k;
      // A huge y scale means "flat": only push across, never up or down.
      if (scale.y < 999) n.vy = (n.vy ?? 0) + q.y * scale.y * k;
      n.vz = (n.vz ?? 0) + q.z * scale.z * k;
    }
  };
  force.initialize = (nodes: N[]) => {
    list = nodes;
  };
  return force;
}

/** The ring a memory orbits on in the "orbits" layout, by importance. */
export function orbitRadius(importance: number, count: number) {
  const ring = 5 - Math.min(5, Math.max(1, Math.round(importance)));
  const gap = 30 + Math.sqrt(count) * 3;
  return ring === 0 ? gap * 0.45 : gap * 0.45 + ring * gap;
}

/** Applies a layout's forces. Returns ring radii for the orbits layout. */
export function applyLayout<N extends LayoutNode>(
  set: ForceSetter,
  layout: LookLayout,
  ctx: LayoutContext,
  charge: { strength: (n: number) => void } | undefined,
  link: { distance: (n: number) => unknown; strength: (n: number) => unknown } | undefined,
) {
  const n = Math.max(1, ctx.count);
  // Clear the custom forces from any previous layout.
  for (const name of ["shape", "shape2", "x", "y", "z"]) set(name, null);
  charge?.strength(-130);
  link?.distance(48);
  link?.strength(0.35);
  const v = new THREE.Vector3();

  switch (layout) {
    case "cluster": {
      set("x", forceX<N>(0).strength(ctx.portrait ? 0.16 : 0.05));
      set("y", forceY<N>(0).strength(ctx.portrait ? 0.008 : 0.05));
      set("z", forceZ<N>(0).strength(0.05));
      return [];
    }
    case "lattice": {
      // Clustered, then settled onto the points of a crystal grid.
      const step = 34;
      set("x", forceX<N>(0).strength(0.05));
      set("y", forceY<N>(0).strength(0.05));
      set("z", forceZ<N>(0).strength(0.05));
      link?.distance(step * 1.3);
      set(
        "shape",
        toward<N>(
          (node) =>
            v.set(
              Math.round((node.x ?? 0) / step) * step,
              Math.round((node.y ?? 0) / step) * step,
              Math.round((node.z ?? 0) / step) * step,
            ),
          0.12,
        ),
      );
      return [];
    }
    case "shell": {
      // Spread over the surface of a sphere, like stars on the sky.
      const R = 50 + Math.sqrt(n) * 11;
      charge?.strength(-90);
      link?.strength(0.05);
      const origin = new THREE.Vector3();
      const unit = new THREE.Vector3(1, 1, 1);
      set("shape", radial<N>(() => R, () => origin, unit, 0.35));
      return [];
    }
    case "brain": {
      // Two hemispheres side by side; memories settle into the outer layer
      // of each, like a cortex.
      // Matches the Blender brain model (public/models/brain.glb) scaled by R.
      const R = brainRadius(n);
      const scale = new THREE.Vector3(R * 0.36, R * 0.64, R * 0.9);
      const left = new THREE.Vector3(-R * 0.37, R * 0.25, 0);
      const right = new THREE.Vector3(R * 0.37, R * 0.25, 0);
      const side = (node: N) => (seeded(`${node.id}:hemi`)() < 0.5 ? left : right);
      link?.strength(0.12);
      charge?.strength(-70);
      set("shape", radial<N>((node) => 0.62 + seeded(`${node.id}:depth`)() * 0.3, side, scale, 0.4));
      return [R];
    }
    case "disc": {
      // A two-armed spiral galaxy, oldest memories at the core.
      link?.strength(0.04);
      charge?.strength(-60);
      set("y", forceY<N>((node) => (seeded(`${node.id}:thick`)() - 0.5) * 10).strength(0.4));
      set(
        "shape",
        toward<N>(
          (node) => {
            const i = ctx.order(node.id);
            const arm = i % 2;
            const rr = 10 + Math.sqrt(i + 1) * 30;
            const theta = arm * Math.PI + rr * 0.035;
            return v.set(Math.cos(theta) * rr, node.y ?? 0, Math.sin(theta) * rr);
          },
          0.14,
          [1, 0, 1],
        ),
      );
      return [];
    }
    case "helix": {
      // Two strands twisting upward through time: oldest at the bottom.
      const rise = 11;
      const radius = 62 + Math.sqrt(n) * 3;
      link?.strength(0.02);
      charge?.strength(-25);
      set(
        "shape",
        toward<N>(
          (node) => {
            const i = ctx.order(node.id);
            // About a third of a turn every few memories, so the twist reads clearly.
            const theta = i * 0.36 + (i % 2) * Math.PI;
            return v.set(Math.cos(theta) * radius, (i - (n - 1) / 2) * rise, Math.sin(theta) * radius);
          },
          0.35,
        ),
      );
      return [];
    }
    case "orbits": {
      // Rings by importance around the core, nearly in one plane.
      link?.strength(0.03);
      charge?.strength(-80);
      const origin = new THREE.Vector3();
      const flat = new THREE.Vector3(1, 1000, 1);
      set("shape", radial<N>((node) => orbitRadius(node.data.importance, n), () => origin, flat, 0.4));
      set("y", forceY<N>((node) => (seeded(`${node.id}:tilt`)() - 0.5) * 8).strength(0.5));
      const radii = new Set<number>();
      for (let imp = 1; imp <= 5; imp++) radii.add(Math.round(orbitRadius(imp, n)));
      return [...radii];
    }
    case "tree": {
      // Grows upward from the most connected memory, spreading as it rises.
      const level = 46;
      link?.strength(0.15);
      set("y", forceY<N>((node) => ctx.depth(node.id) * level - level * 1.5).strength(0.5));
      const origin = new THREE.Vector3();
      const flat = new THREE.Vector3(1, 1000, 1);
      set("shape", radial<N>((node) => ctx.depth(node.id) * 26, () => origin, flat, 0.12));
      return [];
    }
    case "sphere": {
      // Spread evenly over the outside of a globe.
      const R = 55 + Math.sqrt(n) * 10;
      charge?.strength(-60);
      link?.strength(0.03);
      const origin = new THREE.Vector3();
      const unit = new THREE.Vector3(1, 1, 1);
      set("shape", radial<N>(() => R, () => origin, unit, 0.5));
      return [R];
    }
    case "core": {
      // Packed tight around the centre, linked memories closest.
      charge?.strength(-34);
      link?.distance(18);
      link?.strength(0.4);
      set("x", forceX<N>(0).strength(0.1));
      set("y", forceY<N>(0).strength(0.1));
      set("z", forceZ<N>(0).strength(0.1));
      return [coreRadius(n)];
    }
    case "spikes": {
      // Thrown out from the centre along spikes; more important = further out.
      const R = 60 + Math.sqrt(n) * 12;
      charge?.strength(-18);
      link?.strength(0.015);
      set(
        "shape",
        toward<N>((node) => {
          const rand = seeded(`${node.id}:spike`);
          const u = rand() * 2 - 1;
          const a = rand() * Math.PI * 2;
          const r = R * (0.35 + 0.13 * node.data.importance + rand() * 0.35);
          const k = Math.sqrt(1 - u * u);
          return v.set(Math.cos(a) * k * r, u * r * 1.2, Math.sin(a) * k * r);
        }, 0.25),
      );
      return [];
    }
    case "topics": {
      // One form: each topic is a region of its surface (a cap sized by
      // how many memories it holds), its memories the peaks there.
      const R = 55 + Math.sqrt(n) * 13;
      charge?.strength(-22);
      link?.distance(30);
      link?.strength(0.02);
      const golden = Math.PI * (3 - Math.sqrt(5));
      const dirs = new Map<number, THREE.Vector3>();
      const dirOf = (index: number, count: number) => {
        const key = index * 10000 + count;
        let d = dirs.get(key);
        if (!d) {
          const y = count <= 1 ? 0.3 : 1 - ((index + 0.5) / count) * 2;
          const rr = Math.sqrt(Math.max(0, 1 - y * y));
          const a = index * golden + 0.6;
          d = new THREE.Vector3(Math.cos(a) * rr, y, Math.sin(a) * rr).normalize();
          dirs.set(key, d);
        }
        return d;
      };
      const up = new THREE.Vector3(0, 1, 0);
      const side = new THREE.Vector3();
      const fwd = new THREE.Vector3();
      set(
        "shape",
        toward<N>((node) => {
          const t = ctx.topic?.(node.id) ?? { index: 0, count: 1, share: 1 };
          const dir = dirOf(t.index, t.count);
          const rand = seeded(`${node.id}:topic`);
          // Cap angle whose area matches the topic's share of the sphere.
          const cap = Math.acos(THREE.MathUtils.clamp(1 - 2 * Math.min(1, t.share * 1.15), -1, 1)) * 0.85;
          const ang = cap * Math.sqrt(rand());
          const spin = rand() * Math.PI * 2;
          side.crossVectors(Math.abs(dir.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : up, dir).normalize();
          fwd.crossVectors(dir, side);
          // The memories that matter and connect most stand out as the peaks.
          const prom = THREE.MathUtils.clamp((node.r - 3.5) / 8, 0, 1);
          const r = R * (0.7 + 0.42 * prom + rand() * 0.12);
          v.copy(dir)
            .multiplyScalar(Math.cos(ang))
            .addScaledVector(side, Math.sin(ang) * Math.cos(spin))
            .addScaledVector(fwd, Math.sin(ang) * Math.sin(spin))
            .normalize()
            .multiplyScalar(r);
          // A little taller than wide, to fill a portrait screen.
          v.y *= ctx.portrait ? 1.15 : 0.95;
          return v;
        }, 0.22),
      );
      return [];
    }
    case "street": {
      // Over a street map, risen higher the newer the memory.
      const H = streetHeight(n);
      charge?.strength(-90);
      link?.strength(0.05);
      set("y", forceY<N>((node) => (n > 1 ? ctx.order(node.id) / (n - 1) - 0.5 : 0) * H).strength(0.6));
      set("x", forceX<N>(0).strength(0.04));
      set("z", forceZ<N>(0).strength(0.04));
      return [];
    }
    case "radial": {
      // A flat mind map: rings outward from the most connected memory.
      const gap = 34 + Math.sqrt(n) * 1.5;
      charge?.strength(-70);
      link?.strength(0.1);
      // A gentle hill: the centre memory on top, each ring a step lower,
      // so it reads as a 3D landscape rather than a flat sheet.
      set(
        "y",
        forceY<N>((node) => Math.max(0, 3.5 - ctx.depth(node.id)) * gap * 0.32 + (seeded(`${node.id}:lift`)() - 0.5) * 6).strength(0.7),
      );
      const origin = new THREE.Vector3();
      const flat = new THREE.Vector3(1, 1000, 1);
      set("shape", radial<N>((node) => ctx.depth(node.id) * gap, () => origin, flat, 0.25));
      const radii: number[] = [];
      for (let d = 1; d <= 6; d++) radii.push(d * gap);
      return radii;
    }
    default:
      return [];
  }
}

/** Size of the see-through brain for n memories. */
export const brainRadius = (n: number) => 70 + Math.sqrt(n) * 12;

/** Roughly how far a packed core reaches. */
export const coreRadius = (n: number) => 18 + Math.sqrt(n) * 7;
/** Height of the street-rise column. */
export const streetHeight = (n: number) => Math.min(120 + Math.sqrt(n) * 22, 50 + n * 14);
