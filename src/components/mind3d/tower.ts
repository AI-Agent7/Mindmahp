import * as THREE from "three";
import { CSS2DObject } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import { createFibreMaterial, getGlowTexture, getRingTexture, seeded, type NodeVisual } from "./visuals";

/**
 * The "tower" view: memories hang in layers inside a glass box, most important
 * at the top, each trailing fine threads down to a street-map floor. Muted red,
 * cream and yellow on black, after Samuel's reference pictures.
 */

/** Importance 1 (bottom) … 5 (top) → its layer colour. */
export const LAYER_COLORS = ["#d8cf7a", "#ece3c6", "#f1d2b0", "#e58a6a", "#dd4a3c"] as const;
export const layerColor = (importance: number) =>
  new THREE.Color(LAYER_COLORS[THREE.MathUtils.clamp(Math.round(importance), 1, 5) - 1]);
const THREAD = new THREE.Color("#d9c75a");

/** Vertical distance between importance layers, in world units. */
export const layerSpacing = (count: number) => 44 + 6 * Math.sqrt(Math.max(1, count));
/** Layers sit at ±0.35 and ±0.7 of the box's half-height. */
export const HALF_HEIGHT_PER_SPACING = 1 / 0.35;

export interface TowerNodeVisual extends NodeVisual {
  /** Fine threads falling from the node to the floor; scale.y = drop height. */
  drops: THREE.LineSegments;
}

export function createTowerNode(
  id: string,
  radius: number,
  importance: number,
  pinned: boolean,
  light: boolean,
): TowerNodeVisual {
  const rand = seeded(id);
  // Pale layers are toned down so they read as cream, not white glare.
  const color = layerColor(importance).multiplyScalar(importance <= 3 ? 0.78 : 1);
  const group = new THREE.Group();

  // Faint glow, so bloom lifts it a little without turning it neon.
  const core = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: getGlowTexture(),
      color: color.clone().multiplyScalar(0.8),
      transparent: true,
      opacity: 0.35,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  core.scale.setScalar(radius * 2.2);
  group.add(core);

  const hot = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: getGlowTexture(),
      color: 0xfff6e8,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  hot.scale.setScalar(radius * 0.4);
  group.add(hot);

  // A softly filled ball for volume, wrapped in a fine wireframe.
  const fill = new THREE.Mesh(
    new THREE.SphereGeometry(radius, 16, 12),
    new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.09,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  group.add(fill);

  const shellMaterial = new THREE.LineBasicMaterial({
    color,
    transparent: true,
    opacity: 0.6,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const shell = new THREE.LineSegments(
    new THREE.WireframeGeometry(new THREE.SphereGeometry(radius, light ? 10 : 14, light ? 7 : 10)),
    shellMaterial,
  );
  group.add(shell);

  // Drop threads: straight down with a little spread, fading as they fall.
  const count = Math.round((light ? 6 : 10) + importance * (light ? 2.5 : 4));
  const pos = new Float32Array(count * 2 * 3);
  const cols = new Float32Array(count * 2 * 3);
  const ts = new Float32Array(count * 2);
  const seeds = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    const a = rand() * Math.PI * 2;
    const r0 = radius * 0.6 * Math.sqrt(rand());
    const spread = radius * (0.5 + rand() * 2.5);
    const seed = rand();
    // Top end (unit y = 0) at the node, bottom end (unit y = -1) at the floor.
    pos.set([Math.cos(a) * r0, 0, Math.sin(a) * r0], i * 6);
    pos.set([Math.cos(a) * (r0 + spread), -1, Math.sin(a) * (r0 + spread)], i * 6 + 3);
    const top = color.clone().lerp(THREAD, 0.35);
    cols.set([top.r, top.g, top.b, THREAD.r, THREAD.g, THREAD.b], i * 6);
    ts.set([0, 1], i * 2);
    seeds.set([seed, seed], i * 2);
  }
  const dropGeometry = new THREE.BufferGeometry();
  dropGeometry.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  dropGeometry.setAttribute("color", new THREE.BufferAttribute(cols, 3));
  dropGeometry.setAttribute("t", new THREE.BufferAttribute(ts, 1));
  dropGeometry.setAttribute("seed", new THREE.BufferAttribute(seeds, 1));
  const spikeMaterial = createFibreMaterial(0.3, 0.85);
  const drops = new THREE.LineSegments(dropGeometry, spikeMaterial);
  drops.frustumCulled = false;
  group.add(drops);

  const hit = new THREE.Mesh(
    new THREE.SphereGeometry(Math.max(radius * 1.8, 8), 10, 8),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
  );
  group.add(hit);

  const ring = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: getRingTexture(false), color: 0xfff1dc, transparent: true, opacity: 0, depthWrite: false }),
  );
  ring.scale.setScalar(radius * 3.4);
  group.add(ring);

  let pin: THREE.Sprite | null = null;
  if (pinned) {
    pin = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: getRingTexture(true), color: 0xfff1dc, transparent: true, opacity: 0.55, depthWrite: false }),
    );
    pin.scale.setScalar(radius * 2.7);
    group.add(pin);
  }

  return {
    group,
    core,
    hot,
    shell,
    shellMaterial,
    spikes: drops,
    spikeMaterial,
    drops,
    ring,
    pin,
    radius,
  };
}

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
  new THREE.LineBasicMaterial({
    color,
    transparent: true,
    opacity,
    depthWrite: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });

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
    for (let k = -2.0; k <= 2.0; k += 0.07 + rand() * 0.09) {
      const wobble = (rand() - 0.5) * 0.05;
      let u = -2.0;
      while (u < 2.0) {
        const len = 0.08 + rand() * 0.25;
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

  // Glass box edges.
  const box = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(2, 2, 2)),
    LINE(0xe9ecf5, 0.32, false),
  );
  group.add(box);

  // Mesh layers at each importance level, brightest at top and bottom.
  const cells = light ? 18 : 28;
  for (const [i, y] of [-0.7, -0.35, 0, 0.35, 0.7].entries()) {
    const opacity = i === 0 || i === 4 ? 0.05 : 0.03;
    group.add(segments(meshLayer(y, rand, cells), LINE(0xc4c8d6, opacity)));
  }

  // Street-map floor and its river.
  const { streets, river } = streetMap(rand);
  group.add(segments(streets, LINE(0xc9ccd6, light ? 0.2 : 0.17)));
  group.add(segments(river, LINE(0x7d9bd0, 0.45)));

  // Fine dust in the box.
  const dustCount = light ? 220 : 480;
  const dust = new Float32Array(dustCount * 3);
  for (let i = 0; i < dustCount; i++) dust.set([rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1], i * 3);
  const dustGeometry = new THREE.BufferGeometry();
  dustGeometry.setAttribute("position", new THREE.BufferAttribute(dust, 3));
  group.add(
    new THREE.Points(
      dustGeometry,
      new THREE.PointsMaterial({
        color: 0xe8dcc0,
        size: 1,
        sizeAttenuation: false,
        transparent: true,
        opacity: 0.25,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    ),
  );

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
