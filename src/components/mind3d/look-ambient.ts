import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { Look } from "./looks";
import { createDotMaterial, trackDots } from "./materials";
import { getGlowTexture, seeded } from "./visuals";

/**
 * The space around a look's map: backdrop, lights, and a little atmosphere.
 * Nothing in it can be mistaken for a memory: stars and motes are far away,
 * tiny and dim, and they never take part in the map.
 */
export interface LookAmbient {
  group: THREE.Group;
  tick(camera: THREE.Camera, time: number): void;
  /** How far the map reaches, so grids and rings fit around it. */
  setExtent(radius: number, floorY: number): void;
  /** Orbit radii for the rings look. */
  setRings(radii: number[]): void;
  dispose(): void;
}

function backdropTexture(stops: readonly [string, string, string], seed: string, light: boolean) {
  const w = 512;
  const h = 1024;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  const g = ctx.createRadialGradient(w * 0.5, h * 0.42, 0, w * 0.5, h * 0.5, h * 0.62);
  g.addColorStop(0, stops[0]);
  g.addColorStop(0.55, stops[1]);
  g.addColorStop(1, stops[2]);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  // A whisper of grain so gradients never band (paper gets a bit more).
  const img = ctx.getImageData(0, 0, w, h);
  const rand = seeded(seed);
  const amount = light ? 9 : 5;
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (rand() - 0.5) * amount;
    img.data[i] += n;
    img.data[i + 1] += n;
    img.data[i + 2] += n;
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function dots(
  count: number,
  place: (rand: () => number, out: number[]) => void,
  opts: { color: THREE.ColorRepresentation; size: number; opacity: number; additive?: boolean; seed: string; sizeSpread?: number },
) {
  const rand = seeded(opts.seed);
  const pos = new Float32Array(count * 3);
  const size = new Float32Array(count);
  const alpha = new Float32Array(count);
  const p: number[] = [];
  for (let i = 0; i < count; i++) {
    p.length = 0;
    place(rand, p);
    pos.set(p, i * 3);
    size[i] = 0.5 + Math.pow(rand(), 3) * (opts.sizeSpread ?? 1.2);
    alpha[i] = 0.25 + rand() * 0.75;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute("size", new THREE.BufferAttribute(size, 1));
  geometry.setAttribute("alpha", new THREE.BufferAttribute(alpha, 1));
  const points = new THREE.Points(
    geometry,
    trackDots(createDotMaterial({ color: opts.color, size: opts.size, opacity: opts.opacity, additive: opts.additive ?? true })),
  );
  points.frustumCulled = false;
  points.raycast = () => undefined;
  return points;
}

/** A point on a sphere shell of radius between r0 and r1. */
const shell = (r0: number, r1: number, flatten = 1) => (rand: () => number, out: number[]) => {
  const r = r0 + rand() * (r1 - r0);
  const u = rand() * 2 - 1;
  const a = rand() * Math.PI * 2;
  const s = Math.sqrt(1 - u * u);
  out.push(Math.cos(a) * s * r, u * r * flatten, Math.sin(a) * s * r);
};

function circle(radius: number, segments = 128) {
  return new THREE.BufferGeometry().setFromPoints(
    Array.from({ length: segments + 1 }, (_, k) => {
      const a = (k / segments) * Math.PI * 2;
      return new THREE.Vector3(Math.cos(a) * radius, 0, Math.sin(a) * radius);
    }),
  );
}

export function createLookAmbient(scene: THREE.Scene, renderer: THREE.WebGLRenderer, look: Look, light: boolean): LookAmbient {
  const group = new THREE.Group();
  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(x: T) => (disposables.push(x), x);

  // Backdrop.
  const backdrop = look.backdrop ? keep(backdropTexture(look.backdrop, look.id, Boolean(look.lightTheme))) : null;
  const previousBackground = scene.background;
  scene.background = backdrop ?? new THREE.Color(look.background);

  // Image-based reflections for the lit materials.
  const lit = look.node === "glossy" || look.node === "crystal" || look.node === "ink";
  const previousEnv = scene.environment;
  const previousEnvIntensity = scene.environmentIntensity;
  if (lit) {
    const pmrem = keep(new THREE.PMREMGenerator(renderer));
    const room = new RoomEnvironment();
    const env = keep(pmrem.fromScene(room, 0.04).texture);
    room.dispose();
    scene.environment = env;
    scene.environmentIntensity = look.node === "crystal" ? 0.9 : look.node === "ink" ? 0.25 : 0.4;
  }
  const hemi = new THREE.HemisphereLight(look.lightTheme ? 0xffffff : 0xfff1e6, look.lightTheme ? 0xd6cfc2 : 0x111116, look.lightTheme ? 1.2 : 0.15);
  group.add(hemi);
  const key = new THREE.DirectionalLight(0xffffff, look.lightTheme ? 1.6 : 1.9);
  group.add(key, key.target);
  const fill = new THREE.DirectionalLight(look.node === "crystal" ? 0xc4b5fd : 0xffe4d6, 0.4);
  group.add(fill, fill.target);

  const additive = !look.lightTheme;
  const spinners: THREE.Object3D[] = [];
  let rings: THREE.Group | null = null;
  let grid: THREE.Group | null = null;
  let scan: THREE.Mesh | null = null;
  let drift: THREE.Points | null = null;

  switch (look.ambient) {
    case "stars": {
      group.add(dots(light ? 900 : 1800, shell(700, 1100), { color: 0xdfe6ff, size: 1.4, opacity: 0.7, seed: "stars", sizeSpread: 2 }));
      group.add(dots(light ? 120 : 240, shell(500, 800), { color: 0xffe2b8, size: 2.2, opacity: 0.6, seed: "stars-warm" }));
      break;
    }
    case "nebula": {
      group.add(dots(light ? 600 : 1200, shell(650, 1100), { color: 0xd9d4ff, size: 1.3, opacity: 0.55, seed: "neb-stars", sizeSpread: 1.6 }));
      // A few vast, faint clouds of colour far behind everything.
      const rand = seeded(`${look.id}-clouds`);
      const tints = [look.palette[0], look.palette[3], look.palette[4], look.thread];
      for (let i = 0; i < 7; i++) {
        const material = new THREE.SpriteMaterial({
          map: getGlowTexture(),
          color: tints[i % tints.length],
          transparent: true,
          opacity: (look.bloom && look.bloom.strength > 1 ? 0.025 : 0.05) + rand() * 0.03,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          fog: false,
        });
        const cloud = new THREE.Sprite(material);
        const p: number[] = [];
        shell(600, 850, 0.6)(rand, p);
        cloud.position.set(p[0], p[1], p[2]);
        cloud.scale.setScalar(500 + rand() * 600);
        group.add(cloud);
      }
      break;
    }
    case "void": {
      group.add(dots(light ? 300 : 600, shell(500, 1000), { color: 0x8fb8ff, size: 1, opacity: 0.35, seed: "void" }));
      break;
    }
    case "deep": {
      // Marine snow: tiny motes slowly rising.
      drift = dots(light ? 300 : 600, shell(120, 650), { color: 0xbfe9ff, size: 1.1, opacity: 0.28, seed: "snow" });
      group.add(drift);
      break;
    }
    case "rings": {
      group.add(dots(light ? 700 : 1400, shell(700, 1100), { color: 0xe5e7ff, size: 1.2, opacity: 0.55, seed: "ring-stars", sizeSpread: 1.6 }));
      rings = new THREE.Group();
      group.add(rings);
      break;
    }
    case "holo": {
      // A projector: the outline of the sphere the memories are cast on, a
      // scanning band, and a base disc.
      const shellMaterial = new THREE.LineBasicMaterial({ color: look.thread, transparent: true, opacity: 0.06, blending: THREE.AdditiveBlending, depthWrite: false });
      const sphere = new THREE.LineSegments(keep(new THREE.WireframeGeometry(new THREE.IcosahedronGeometry(1, 3))), shellMaterial);
      sphere.raycast = () => undefined;
      sphere.name = "holo-shell";
      group.add(sphere);
      spinners.push(sphere);
      scan = new THREE.Mesh(
        new THREE.TorusGeometry(1, 0.004, 4, 160),
        new THREE.MeshBasicMaterial({ color: look.thread, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false }),
      );
      scan.rotation.x = Math.PI / 2;
      scan.raycast = () => undefined;
      group.add(scan);
      grid = new THREE.Group();
      group.add(grid);
      group.add(dots(light ? 200 : 400, shell(500, 900), { color: 0x67e8f9, size: 1, opacity: 0.3, seed: "holo-dust" }));
      break;
    }
    case "blueprint": {
      grid = new THREE.Group();
      group.add(grid);
      break;
    }
    case "paper": {
      break;
    }
    case "studio":
    default: {
      group.add(dots(light ? 260 : 520, shell(120, 540, 0.8), { color: 0xe9ddd2, size: 1.4, opacity: 0.3, seed: "studio", additive }));
      break;
    }
  }

  let extent = 100;
  let floorY = -100;
  const buildGrid = () => {
    if (!grid) return;
    for (const child of [...grid.children]) {
      grid.remove(child);
      (child as THREE.LineSegments).geometry.dispose();
    }
    const holo = look.ambient === "holo";
    const size = Math.ceil((extent * 2.6) / 20) * 20;
    const step = holo ? 20 : 12;
    const pts: number[] = [];
    const major: number[] = [];
    for (let v = -size; v <= size; v += step) {
      const isMajor = Math.round(v / step) % 5 === 0;
      const target = isMajor ? major : pts;
      if (holo) {
        // Concentric circles on the base disc.
        continue;
      }
      target.push(-size, 0, v, size, 0, v, v, 0, -size, v, 0, size);
    }
    const color = holo ? look.thread : "#cfe3ff";
    const make = (arr: number[], opacity: number) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(arr, 3));
      const seg = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false }));
      seg.raycast = () => undefined;
      return seg;
    };
    if (holo) {
      for (let r = 20; r <= extent * 1.3; r += 20) {
        const ring = new THREE.Line(circle(r, 96), new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.14, blending: THREE.AdditiveBlending, depthWrite: false }));
        ring.raycast = () => undefined;
        grid.add(ring);
      }
    } else {
      grid.add(make(pts, 0.12), make(major, 0.28));
    }
    grid.position.y = floorY;
  };

  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  return {
    group,
    tick(camera, time) {
      right.setFromMatrixColumn(camera.matrixWorld, 0);
      up.setFromMatrixColumn(camera.matrixWorld, 1);
      const d = camera.position.length();
      key.position.copy(camera.position).addScaledVector(right, -d * 2.2).addScaledVector(up, d * 1.6);
      fill.position.copy(camera.position).addScaledVector(right, d * 0.8).addScaledVector(up, -d * 0.2);
      for (const s of spinners) s.rotation.y = time * 0.05;
      if (scan) {
        // The scanning band sweeps up and down the sphere.
        const y = Math.sin(time * 0.6) * extent * 0.9;
        scan.position.y = y;
        const r = Math.sqrt(Math.max(1, extent * extent - y * y));
        scan.scale.setScalar(r);
      }
      if (drift) drift.position.y = ((time * 6) % 200) - 100;
    },
    setExtent(radius, floor) {
      if (Math.abs(radius - extent) < 4 && Math.abs(floor - floorY) < 4) return;
      extent = radius;
      floorY = floor;
      const shellObj = group.getObjectByName("holo-shell");
      if (shellObj) shellObj.scale.setScalar(radius * 1.05);
      buildGrid();
    },
    setRings(radii) {
      if (!rings) return;
      for (const child of [...rings.children]) {
        rings.remove(child);
        (child as THREE.Line).geometry.dispose();
      }
      for (const r of radii) {
        const line = new THREE.Line(
          circle(r),
          new THREE.LineBasicMaterial({ color: look.thread, transparent: true, opacity: 0.16, depthWrite: false }),
        );
        line.raycast = () => undefined;
        rings.add(line);
      }
    },
    dispose() {
      scene.background = previousBackground;
      scene.environment = previousEnv;
      scene.environmentIntensity = previousEnvIntensity;
      for (const d of disposables) d.dispose();
      group.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose?.();
      });
    },
  };
}
