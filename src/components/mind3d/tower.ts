import * as THREE from "three";
import { CSS2DObject } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import { createDotMaterial, createHairMaterial, trackDots } from "./materials";
import { TOWER_COLORS, memoryColor } from "./memory";
import { seeded } from "./visuals";

/**
 * The "tower" view: memories hang in layers inside a glass box, most important
 * at the top, each trailing fine threads down to a street-map floor. Muted red,
 * cream and yellow on black, after Samuel's reference pictures.
 */

/** Importance 1 (bottom) … 5 (top) → its layer colour. */
export const LAYER_COLORS = TOWER_COLORS;
export const layerColor = (importance: number) => memoryColor("tower", importance);

/** Vertical distance between importance layers, in world units. */
export const layerSpacing = (count: number) => 44 + 6 * Math.sqrt(Math.max(1, count));
/** Layers sit at ±0.35 and ±0.7 of the box's half-height. */
export const HALF_HEIGHT_PER_SPACING = 1 / 0.35;

// ---------------------------------------------------------------------------
// Ambient: glass box, mesh layers, street-map floor. Structure, never data.

export interface TowerAmbient {
  group: THREE.Group;
  /** Half-width (x/z) and half-height (y) the box should ease toward. */
  setBounds(halfWidth: number, halfHeight: number): void;
  /** World y of the floor right now. */
  floorY(): number;
  bounds(): { halfWidth: number; halfHeight: number };
  tick(time: number): void;
}

const LINE = (color: THREE.ColorRepresentation, opacity: number, additive = true) =>
  createHairMaterial(color, opacity, additive);

function segments(points: number[], material: THREE.LineBasicMaterial) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  const l = new THREE.LineSegments(g, material);
  l.frustumCulled = false;
  return l;
}

/** A procedural street map on the unit square, a little wider than the box. */
function streetMap(rand: () => number) {
  const streets: number[] = [];
  const river: number[] = [];
  const E = 1.45;
  const clip = (x: number, z: number) => Math.abs(x) <= E && Math.abs(z) <= E;
  const add = (ax: number, az: number, bx: number, bz: number) => {
    if (clip(ax, az) && clip(bx, bz)) streets.push(ax, -1, az, bx, -1, bz);
  };
  const angle = 0.42;
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  const rot = (u: number, v: number) => [u * ca - v * sa, u * sa + v * ca] as const;
  // Two families of streets, slightly irregular, broken into blocks.
  for (const dir of [0, 1]) {
    for (let k = -2.0; k <= 2.0; k += 0.045 + rand() * 0.06) {
      const wobble = (rand() - 0.5) * 0.05;
      let u = -2.0;
      while (u < 2.0) {
        const len = 0.05 + rand() * 0.2;
        if (rand() > 0.12) {
          const [ax, az] = dir ? rot(k, u) : rot(u, k);
          const [bx, bz] = dir ? rot(k + wobble, u + len) : rot(u + len, k + wobble);
          add(ax, az, bx, bz);
        }
        u += len;
      }
    }
  }
  // A few long avenues across the grid.
  for (let i = 0; i < 5; i++) {
    const a = rand() * Math.PI;
    const off = (rand() - 0.5) * 1.6;
    const dx = Math.cos(a);
    const dz = Math.sin(a);
    for (let s = -2.2; s < 2.2; s += 0.05) {
      const ax = dx * s - dz * off;
      const az = dz * s + dx * off;
      add(ax, az, ax + dx * 0.05, az + dz * 0.05);
    }
  }
  // A meandering river.
  let px = -E;
  let pz = -0.6;
  for (let s = 0; s < 120; s++) {
    const nx = px + 0.026;
    const nz = -0.6 + Math.sin(s * 0.09) * 0.35 + Math.sin(s * 0.23) * 0.08 + s * 0.008;
    if (clip(nx, nz)) river.push(px, -1, pz, nx, -1, nz);
    px = nx;
    pz = nz;
  }
  return { streets, river };
}

/** A fine horizontal mesh with a gentle wave, like the slabs in the reference. */
function meshLayer(y: number, rand: () => number, cells: number) {
  const pts: number[] = [];
  const phase = rand() * 10;
  const h = (x: number, z: number) => y + 0.012 * Math.sin(x * 5 + phase) * Math.cos(z * 4 - phase);
  for (let i = 0; i <= cells; i++) {
    const a = -1 + (2 * i) / cells;
    for (let j = 0; j < cells; j++) {
      const b0 = -1 + (2 * j) / cells;
      const b1 = -1 + (2 * (j + 1)) / cells;
      pts.push(a, h(a, b0), b0, a, h(a, b1), b1);
      pts.push(b0, h(b0, a), a, b1, h(b1, a), a);
    }
  }
  return pts;
}

export function createTowerAmbient(light: boolean): TowerAmbient {
  const group = new THREE.Group();
  const rand = seeded("tower");

  // Glass box edges, with a measuring ruler down one corner.
  const box = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(2, 2, 2)),
    LINE(0xe9ecf5, 0.42, false),
  );
  group.add(box);
  const ruler: number[] = [];
  for (let i = 0; i <= 40; i++) {
    const y = -1 + i / 20;
    const len = i % 5 === 0 ? 0.06 : 0.025;
    ruler.push(1, y, 1, 1 + len, y, 1);
  }
  group.add(segments(ruler, LINE(0xe9ecf5, 0.35, false)));

  // Mesh slabs at each importance level, brightest at top and bottom: two
  // fine sheets close together, so each layer has a little thickness.
  const cells = light ? 30 : 44;
  for (const [i, y] of [-0.7, -0.35, 0, 0.35, 0.7].entries()) {
    const opacity = i === 0 || i === 4 ? 0.075 : 0.05;
    group.add(segments(meshLayer(y, rand, cells), LINE(0xc4c8d6, opacity)));
    group.add(segments(meshLayer(y - 0.035, rand, Math.round(cells / 2)), LINE(0xc4c8d6, opacity * 0.6)));
  }

  // Street-map floor and its river.
  const { streets, river } = streetMap(rand);
  group.add(segments(streets, LINE(0xc9ccd6, light ? 0.3 : 0.26)));
  group.add(segments(river, LINE(0x7d9bd0, 0.6)));

  // Very faint dust in the box, well below any memory, so every visible
  // sphere is a real memory.
  const dustCount = light ? 250 : 450;
  const dust = new Float32Array(dustCount * 3);
  const dustSize = new Float32Array(dustCount);
  const dustAlpha = new Float32Array(dustCount);
  for (let i = 0; i < dustCount; i++) {
    dust.set([rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1], i * 3);
    dustSize[i] = 0.5 + Math.pow(rand(), 3) * 0.6;
    dustAlpha[i] = 0.2 + rand() * 0.5;
  }
  const dustGeometry = new THREE.BufferGeometry();
  dustGeometry.setAttribute("position", new THREE.BufferAttribute(dust, 3));
  dustGeometry.setAttribute("size", new THREE.BufferAttribute(dustSize, 1));
  dustGeometry.setAttribute("alpha", new THREE.BufferAttribute(dustAlpha, 1));
  const motes = new THREE.Points(
    dustGeometry,
    trackDots(createDotMaterial({ color: 0xe8dcc0, size: 0.9, opacity: 0.16 })),
  );
  motes.frustumCulled = false;
  motes.raycast = () => undefined;
  group.add(motes);

  // Small annotations on the box edge, like the reference's margin notes.
  const ticks = ["Faint", "Passing", "Noted", "Strong", "Core"];
  for (const [i, text] of ticks.entries()) {
    const el = document.createElement("div");
    el.className = "mind-tick";
    el.textContent = text;
    const obj = new CSS2DObject(el);
    obj.position.set(1.04, -0.7 + i * 0.35, 1);
    obj.center.set(0, 0.5);
    group.add(obj);
  }

  let halfWidth = 80;
  let halfHeight = 160;
  let targetW = 80;
  let targetH = 160;
  const apply = () => group.scale.set(halfWidth, halfHeight, halfWidth);
  apply();

  return {
    group,
    setBounds(w, h) {
      targetW = w;
      targetH = h;
    },
    floorY: () => -halfHeight,
    bounds: () => ({ halfWidth: targetW, halfHeight: targetH }),
    tick() {
      halfWidth += (targetW - halfWidth) * 0.05;
      halfHeight += (targetH - halfHeight) * 0.05;
      apply();
    },
  };
}
