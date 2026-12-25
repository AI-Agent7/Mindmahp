import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

/**
 * The brain model (Blender, from FreeSurfer / MNI templates; licences in
 * public/models/brain-LICENSES.txt), drawn as glass: the far side of the
 * cortex faintly, the cerebellum and stem inside, then the near side over
 * everything with a bright fresnel rim, so memories show through it.
 */
let brainPromise: Promise<THREE.Object3D[]> | null = null;
function brainMaterial(matcap: THREE.Texture, side: THREE.Side, body: number, rim: number, opacity: number) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side,
    vertexColors: true,
    uniforms: { matcap: { value: matcap } },
    vertexShader: /* glsl */ `
      varying vec3 vN; varying vec3 vV; varying float vAo;
      void main() {
        vAo = color.r;
        vec4 p = modelViewMatrix * vec4(position, 1.0);
        vN = normalMatrix * normal; vV = -p.xyz;
        gl_Position = projectionMatrix * p;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D matcap;
      varying vec3 vN; varying vec3 vV; varying float vAo;
      void main() {
        vec3 N = normalize(vN) * (gl_FrontFacing ? 1.0 : -1.0);
        vec3 V = normalize(vV);
        vec3 x = normalize(vec3(V.z, 0.0, -V.x)); vec3 y = cross(V, x);
        vec2 uv = vec2(dot(x, N), dot(y, N)) * 0.49 + 0.5;
        vec3 k = texture2D(matcap, uv).rgb;
        float f = pow(1.0 - abs(dot(N, V)), 2.2);
        float a = clamp(${body.toFixed(3)} + ${rim.toFixed(3)} * f, 0.0, 1.0) * ${opacity.toFixed(3)};
        gl_FragColor = vec4(k * mix(0.35, 1.0, vAo) + vec3(0.42, 0.36, 0.9) * f * 0.55, a);
        #include <colorspace_fragment>
      }`,
  });
}
function loadBrain() {
  brainPromise ??= Promise.all([
    new GLTFLoader().loadAsync("/models/brain.glb"),
    new THREE.TextureLoader().loadAsync("/matcaps/brain.webp"),
  ]).then(([gltf, matcap]) => {
    matcap.colorSpace = THREE.SRGBColorSpace;
    const cortex = gltf.scene.getObjectByName("cortex") as THREE.Mesh;
    const inner = gltf.scene.getObjectByName("inner") as THREE.Mesh;
    const back = new THREE.Mesh(cortex.geometry, brainMaterial(matcap, THREE.BackSide, 0.02, 0.45, 0.4));
    back.renderOrder = -3;
    const core = new THREE.Mesh(inner.geometry, brainMaterial(matcap, THREE.FrontSide, 0.18, 0.7, 0.7));
    core.renderOrder = -2;
    const front = new THREE.Mesh(cortex.geometry, brainMaterial(matcap, THREE.FrontSide, 0.1, 0.95, 0.85));
    front.renderOrder = 10;
    const all = [back, core, front];
    for (const m of all) {
      m.raycast = () => undefined;
      m.frustumCulled = false;
    }
    return all;
  });
  return brainPromise;
}
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { Look } from "./looks";
import { createDotMaterial, trackDots } from "./materials";
import { CSS2DObject } from "three/examples/jsm/renderers/CSS2DRenderer.js";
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
  let structure: THREE.Group | null = null;
  let silhouette: THREE.Line | null = null;
  const labels: CSS2DObject[] = [];
  const clear = (g: THREE.Group) => {
    for (const child of [...g.children]) {
      g.remove(child);
      child.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose?.();
        const mat = m.material as THREE.Material | undefined;
        mat?.dispose?.();
      });
    }
    for (const l of labels.splice(0)) {
      l.element.remove();
      l.removeFromParent();
    }
  };
  const lineMat = (color: THREE.ColorRepresentation, opacity: number, additive = false) =>
    new THREE.LineBasicMaterial({
      color,
      transparent: true,
      opacity,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
  const tick = (text: string, pos: THREE.Vector3) => {
    const el = document.createElement("div");
    el.className = "mind-tick";
    el.textContent = text;
    if (look.lightTheme) el.style.color = "rgba(28,25,23,0.55)";
    if (look.ambient === "chart") el.style.color = "rgba(216,203,180,0.6)";
    if (look.ambient === "streets") {
      // Over the lit street map the time marks need a backing to stay readable.
      el.style.color = "rgba(240,236,228,0.9)";
      el.style.background = "rgba(6,6,8,0.72)";
      el.style.padding = "2px 5px";
      el.style.borderRadius = "3px";
    }
    const obj = new CSS2DObject(el);
    obj.position.copy(pos);
    structure?.add(obj);
    labels.push(obj);
  };
  /** Draws the structure that gives each map its shape, sized to the map. */
  const buildStructure = (radii: number[]) => {
    if (!structure) return;
    clear(structure);
    const R = radii[0] ?? 80;
    const add = (o: THREE.Object3D) => {
      o.traverse((c) => ((c as THREE.Mesh).raycast = () => undefined));
      structure!.add(o);
    };
    switch (look.ambient) {
      case "cortex": {
        // A see-through brain modelled in Blender, sized to the memories.
        const brain = new THREE.Group();
        brain.scale.setScalar(R);
        add(brain);
        loadBrain().then((meshes) => {
          if (!structure || brain.parent !== structure) return;
          for (const m of meshes) brain.add(m.clone());
        });
        break;
      }
      case "wireball": {
        // The globe's wire outline: a few great circles and its edge.
        const m = lineMat("#d4d4d8", 0.28);
        for (const [rx, rz] of [
          [0, 0],
          [Math.PI / 2, 0],
          [Math.PI / 2, Math.PI / 2],
          [0.6, 0.4],
          [-0.5, 1.1],
        ]) {
          const c = new THREE.Line(circle(R * 1.02, 160), m);
          c.rotation.set(rx, 0, rz);
          add(c);
        }
        silhouette = new THREE.Line(circle(R * 1.06, 200), lineMat("#e5e7eb", 0.5));
        add(silhouette);
        break;
      }
      case "hull": {
        const outer = new THREE.LineSegments(new THREE.WireframeGeometry(new THREE.IcosahedronGeometry(R * 1.12, 1)), lineMat("#a1a1aa", 0.22));
        const inner = new THREE.LineSegments(new THREE.WireframeGeometry(new THREE.IcosahedronGeometry(R * 0.6, 1)), lineMat("#71717a", 0.08));
        add(outer);
        add(inner);
        break;
      }
      case "ring": {
        // A great ring around the bright core.
        const big = new THREE.Mesh(
          new THREE.TorusGeometry(R * 2.5, 0.7, 8, 320),
          new THREE.MeshBasicMaterial({ color: "#ccfbf1", transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending }),
        );
        big.rotation.x = Math.PI / 2 - 0.35;
        add(big);
        const faint = new THREE.Line(circle(R * 2.68, 320), lineMat("#5eead4", 0.18, true));
        faint.rotation.x = big.rotation.x;
        add(faint);
        silhouette = null;
        break;
      }
      case "chart": {
        // A dotted compass ring with bearings, and a ruler underneath.
        const r = (radii[radii.length - 1] ?? R) * 0.85 + 30;
        const ring = new THREE.Line(circle(r, 240), new THREE.LineDashedMaterial({ color: "#d8cbb4", dashSize: 3, gapSize: 4, transparent: true, opacity: 0.55 }));
        ring.computeLineDistances();
        add(ring);
        const ticks: number[] = [];
        for (let d = 0; d < 360; d += 10) {
          const a = THREE.MathUtils.degToRad(d);
          const len = d % 90 === 0 ? 12 : d % 30 === 0 ? 7 : 4;
          ticks.push(Math.cos(a) * r, 0, Math.sin(a) * r, Math.cos(a) * (r + len), 0, Math.sin(a) * (r + len));
        }
        const tg = new THREE.BufferGeometry();
        tg.setAttribute("position", new THREE.Float32BufferAttribute(ticks, 3));
        add(new THREE.LineSegments(tg, lineMat("#d8cbb4", 0.6)));
        for (const [txt, a] of [["N", -Math.PI / 2], ["E", 0], ["S", Math.PI / 2], ["W", Math.PI]] as const)
          tick(txt, new THREE.Vector3(Math.cos(a) * (r + 22), 0, Math.sin(a) * (r + 22)));
        const rz = r + 46;
        const rl: number[] = [-r, 0, rz, r, 0, rz];
        for (let x = -r, k = 0; x <= r; x += r / 20, k++) rl.push(x, 0, rz, x, 0, rz - (k % 5 === 0 ? 8 : 4));
        const rg = new THREE.BufferGeometry();
        rg.setAttribute("position", new THREE.Float32BufferAttribute(rl, 3));
        add(new THREE.LineSegments(rg, lineMat("#d8cbb4", 0.5)));
        break;
      }
      case "paper": {
        // Faint pencil guide circles where the rings of the map fall.
        for (const r of radii) {
          const c = new THREE.Line(circle(r, 160), lineMat("#78716c", 0.16));
          add(c);
        }
        break;
      }
      default:
        break;
    }
  };
  let lastRadii: number[] = [];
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
    case "paper":
    case "page":
    case "chart":
    case "cortex":
    case "wireball":
    case "hull":
    case "ring":
    case "streets": {
      // Built to size once the map says how big it is (setRings / setExtent).
      structure = new THREE.Group();
      group.add(structure);
      if (look.ambient === "ring") {
        group.add(dots(light ? 400 : 800, shell(500, 1000), { color: 0x99f6e4, size: 1, opacity: 0.3, seed: "core-dust" }));
      }
      if (look.ambient === "chart") {
        group.add(dots(light ? 500 : 1000, shell(60, 420, 0.25), { color: 0xd8cbb4, size: 1, opacity: 0.22, seed: "chart-dust", additive: false }));
      }
      break;
    }
    case "smoke": {
      group.add(dots(light ? 500 : 1000, shell(140, 700), { color: 0x60a5fa, size: 1, opacity: 0.3, seed: "smoke" }));
      break;
    }
    case "field":
      // The fibre field is the whole picture: only the backdrop around it.
      break;
    case "studio":
    default: {
      group.add(dots(light ? 260 : 520, shell(120, 540, 0.8), { color: 0xe9ddd2, size: 1.4, opacity: 0.3, seed: "studio", additive }));
      break;
    }
  }

  let extent = 100;
  let sized = false;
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

  const makeStreetGround = (size: number) => {
    streetBase = size;
    const rand = seeded("streets");
    const N = 2048;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = N;
    const ctx = canvas.getContext("2d")!;
    const px = N / (size * 2);
    const at = (v: number) => (v + size) * px;
    // Parks and a river under the streets.
    ctx.fillStyle = "rgba(120, 150, 110, 0.10)";
    for (let k = 0; k < 7; k++) {
      const x = at((rand() - 0.5) * size * 1.4);
      const y = at((rand() - 0.5) * size * 1.4);
      ctx.fillRect(x, y, (14 + rand() * 30) * px, (14 + rand() * 24) * px);
    }
    ctx.strokeStyle = "rgba(90, 130, 190, 0.22)";
    ctx.lineWidth = 9 * px;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(0, at(size * 0.35));
    ctx.bezierCurveTo(N * 0.3, at(-size * 0.2), N * 0.65, at(size * 0.6), N, at(-size * 0.1));
    ctx.stroke();
    const step = 14;
    const road = (x0: number, y0: number, x1: number, y1: number) => {
      ctx.beginPath();
      ctx.moveTo(at(x0), at(y0));
      ctx.lineTo(at(x1), at(y1));
      ctx.stroke();
    };
    // Side streets: a jittered grid with some blocks merged.
    ctx.lineCap = "butt";
    for (let v = -size; v <= size; v += step) {
      const major = Math.round(v / step) % 4 === 0;
      ctx.strokeStyle = major ? "rgba(225, 225, 235, 0.46)" : "rgba(200, 200, 215, 0.24)";
      ctx.lineWidth = (major ? 1.1 : 0.55) * px;
      let x0 = -size;
      while (x0 < size) {
        const x1 = Math.min(size, x0 + step * (1 + Math.floor(rand() * 3)));
        const j = (rand() - 0.5) * 3;
        if (major || rand() > 0.12) road(x0, v + j, x1, v + j);
        if (major || rand() > 0.12) road(v + j, x0, v + j, x1);
        x0 = x1;
      }
    }
    // Long avenues, warm like street lights.
    ctx.strokeStyle = "rgba(255, 196, 120, 0.42)";
    ctx.lineWidth = 1.6 * px;
    for (let k = 0; k < 6; k++) {
      const a = rand() * Math.PI;
      const o = (rand() - 0.5) * size;
      const dx = Math.cos(a) * size * 1.5;
      const dz = Math.sin(a) * size * 1.5;
      road(o - dx, -dz, o + dx, dz);
    }
    // Fade to nothing at the edge.
    ctx.globalCompositeOperation = "destination-in";
    const fade = ctx.createRadialGradient(N / 2, N / 2, N * 0.12, N / 2, N / 2, N / 2);
    fade.addColorStop(0, "rgba(0,0,0,1)");
    fade.addColorStop(0.6, "rgba(0,0,0,0.75)");
    fade.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, N, N);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 8;
    disposables.push(texture);
    const ground = new THREE.Mesh(
      keep(new THREE.PlaneGeometry(size * 2, size * 2)),
      keep(new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide })),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.renderOrder = -2;
    ground.raycast = () => undefined;
    group.add(ground);
    return ground;
  };
  // The street map is drawn into one texture once; later resizes only
  // rescale the ground. (Rebuilding a 2048px texture on every relayout
  // leaked GPU memory while the map grew, and crashed iPhone Safari.)
  let streetGround: THREE.Mesh | null = null;
  let streetBase = 1;
  const buildStreets = () => {
    if (!structure) return;
    clear(structure);
    const size = Math.max(140, extent * 1.7);
    if (!streetGround) streetGround = makeStreetGround(size);
    streetGround.scale.setScalar(size / streetBase);
    streetGround.position.y = floorY;
    const top = -floorY - 25;
    tick("OLDEST", new THREE.Vector3(extent * 0.9, floorY + 25, 0));
    tick("NEWEST", new THREE.Vector3(extent * 0.9, top, 0));
    tick("MIDDLE", new THREE.Vector3(extent * 0.9, (floorY + 25 + top) / 2, 0));
  };
  void lastRadii;

  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  const flatToScreen = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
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
      // The globe's edge circle always faces you, so it reads as a sphere.
      if (silhouette) silhouette.quaternion.copy(camera.quaternion).multiply(flatToScreen);
    },
    setExtent(radius, floor) {
      // (Always build the first time: a map that happens to match the
      // starting guess would otherwise never get its floor.)
      if (sized && Math.abs(radius - extent) < 4 && Math.abs(floor - floorY) < 4) return;
      sized = true;
      extent = radius;
      floorY = floor;
      const shellObj = group.getObjectByName("holo-shell");
      if (shellObj) shellObj.scale.setScalar(radius * 1.05);
      buildGrid();
      if (look.ambient === "streets") buildStreets();
    },
    setRings(radii) {
      lastRadii = radii;
      // The street map shares the structure group, and is sized by
      // setExtent; rebuilding the structure must not wipe it.
      if (look.ambient === "streets") {
        if (sized) buildStreets();
      } else buildStructure(radii);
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
      if (structure) clear(structure);
      group.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose?.();
      });
    },
  };
}
