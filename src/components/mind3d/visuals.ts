import * as THREE from "three";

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
  void main() {
    vColor = color;
    vT = t;
    vSeed = seed;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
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
  }
`;

export function createFibreMaterial(opacity: number, fade = 0) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: opacity },
      uFlow: { value: 0 },
      uFade: { value: fade },
      uGrow: { value: 1 },
    },
    vertexShader: fibreVertex,
    fragmentShader: fibreFragment,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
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
  beadMaterial: THREE.PointsMaterial;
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
  style: "globe" | "tower" = "globe",
): LinkBundle {
  const rand = seeded(id);
  const tower = style === "tower";
  const list: Strand[] = Array.from({ length: strands }, () => {
    const bow = tower
      ? // Hanging threads: a little sideways drift and a sag under gravity.
        randomUnit(rand).multiplyScalar(0.02 + rand() * 0.06).setY(-(0.08 + rand() * 0.22))
      : randomUnit(rand).multiplyScalar(0.04 + rand() * 0.2);
    return {
      startOffset: randomUnit(rand).multiplyScalar(0.35 + rand() * 0.65),
      endOffset: randomUnit(rand).multiplyScalar(0.35 + rand() * 0.65),
      bow,
      // How far the midpoint is drawn toward the globe's centre: dense core.
      pull: tower ? 0 : 0.1 + rand() * 0.3,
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
    const tint = tower ? new THREE.Color("#d9c75a") : new THREE.Color().setHSL(rand(), 0.6, 0.6);
    for (let k = 0; k < SEGMENTS; k++) {
      for (const tt of [k / SEGMENTS, (k + 1) / SEGMENTS]) {
        // Tower threads turn yellow toward their middle, like the reference.
        const mix = tower ? 0.55 * Math.sin(Math.PI * tt) : 0.16;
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
  const material = createFibreMaterial(0.12);
  const lines = new THREE.LineSegments(geometry, material);
  lines.frustumCulled = false;
  lines.renderOrder = 1;
  // Fibres are drawn, not tapped: the tap target below is far easier to hit.
  lines.raycast = () => undefined;
  const object = new THREE.Group();
  object.add(lines);

  // Beads of light that travel along the link: what passes between the two
  // memories. Their count follows the link's strength.
  const beadCount = Math.max(2, Math.min(7, Math.round(strands / 9)));
  const beadPositions = new Float32Array(beadCount * 3);
  const beadGeometry = new THREE.BufferGeometry();
  beadGeometry.setAttribute("position", new THREE.BufferAttribute(beadPositions, 3).setUsage(THREE.DynamicDrawUsage));
  const beadColor = from.clone().lerp(to, 0.5).lerp(new THREE.Color(0xffffff), 0.35);
  const beadMaterial = new THREE.PointsMaterial({
    map: getGlowTexture(),
    color: beadColor,
    size: 7,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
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
      else c1.multiplyScalar(0.8);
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

// ---------------------------------------------------------------------------
// Nodes

export interface NodeVisual {
  group: THREE.Group;
  core: THREE.Sprite;
  hot: THREE.Sprite;
  shell: THREE.LineSegments;
  shellMaterial: THREE.LineBasicMaterial;
  spikes: THREE.LineSegments;
  spikeMaterial: FibreMaterial;
  ring: THREE.Sprite;
  pin: THREE.Sprite | null;
  radius: number;
}

/**
 * A node: a glowing core inside a translucent wireframe sphere, with a crown
 * of fine spikes radiating out (they read as part of the node, not as data).
 */
export function createNodeVisual(id: string, radius: number, color: THREE.Color, pinned: boolean, light: boolean): NodeVisual {
  const rand = seeded(`${id}:node`);
  const group = new THREE.Group();

  const core = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: getGlowTexture(),
      color,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  core.scale.setScalar(radius * 3.4);
  group.add(core);

  const hot = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: getGlowTexture(),
      color: 0xffffff,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  hot.scale.setScalar(radius * 1.1);
  group.add(hot);

  const shellMaterial = new THREE.LineBasicMaterial({
    color,
    transparent: true,
    opacity: 0.3,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const shell = new THREE.LineSegments(
    new THREE.WireframeGeometry(new THREE.IcosahedronGeometry(radius * 1.25, light ? 1 : 2)),
    shellMaterial,
  );
  shell.rotation.set(rand() * Math.PI, rand() * Math.PI, 0);
  group.add(shell);

  // Spikes
  const count = Math.round((light ? 22 : 40) + radius * (light ? 2 : 4));
  const positions = new Float32Array(count * 6);
  const colors = new Float32Array(count * 6);
  const ts = new Float32Array(count * 2);
  const seeds = new Float32Array(count * 2);
  const dir = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    randomUnit(rand, dir);
    const inner = radius * (0.9 + rand() * 0.4);
    const outer = radius * (1.8 + Math.pow(rand(), 2) * 4.2);
    positions.set([dir.x * inner, dir.y * inner, dir.z * inner, dir.x * outer, dir.y * outer, dir.z * outer], i * 6);
    const tint = color.clone().lerp(new THREE.Color().setHSL(rand(), 0.7, 0.65), 0.25);
    colors.set([tint.r, tint.g, tint.b, tint.r, tint.g, tint.b], i * 6);
    ts.set([0, 1], i * 2);
    const seed = rand();
    seeds.set([seed, seed], i * 2);
  }
  const spikeGeometry = new THREE.BufferGeometry();
  spikeGeometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  spikeGeometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  spikeGeometry.setAttribute("t", new THREE.BufferAttribute(ts, 1));
  spikeGeometry.setAttribute("seed", new THREE.BufferAttribute(seeds, 1));
  const spikeMaterial = createFibreMaterial(0.55, 1);
  const spikes = new THREE.LineSegments(spikeGeometry, spikeMaterial);
  group.add(spikes);

  // Invisible, generous hit area so nodes are easy to tap on a phone.
  const hit = new THREE.Mesh(
    new THREE.SphereGeometry(Math.max(radius * 1.6, 7), 10, 8),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
  );
  group.add(hit);

  const ring = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: getRingTexture(false),
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    }),
  );
  ring.scale.setScalar(radius * 4.2);
  group.add(ring);

  let pin: THREE.Sprite | null = null;
  if (pinned) {
    pin = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: getRingTexture(true),
        color: 0xffffff,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
      }),
    );
    pin.scale.setScalar(radius * 3.2);
    group.add(pin);
  }

  return { group, core, hot, shell, shellMaterial, spikes, spikeMaterial, ring, pin, radius };
}

// ---------------------------------------------------------------------------
// Ambient scene: a faint wireframe globe and dust. Clearly structure, never data.

export interface Ambient {
  group: THREE.Group;
  setRadius(r: number): void;
  tick(time: number): void;
}

export function createAmbient(light: boolean): Ambient {
  const group = new THREE.Group();

  const globePoints: number[] = [];
  const circle = (fn: (a: number) => THREE.Vector3) => {
    const steps = 128;
    for (let i = 0; i < steps; i++) {
      const a = fn((i / steps) * Math.PI * 2);
      const b = fn(((i + 1) / steps) * Math.PI * 2);
      globePoints.push(a.x, a.y, a.z, b.x, b.y, b.z);
    }
  };
  for (let lat = -60; lat <= 60; lat += 30) {
    const phi = (lat * Math.PI) / 180;
    circle((a) => new THREE.Vector3(Math.cos(phi) * Math.cos(a), Math.sin(phi), Math.cos(phi) * Math.sin(a)));
  }
  for (let lon = 0; lon < 180; lon += 30) {
    const th = (lon * Math.PI) / 180;
    circle((a) => new THREE.Vector3(Math.cos(a) * Math.cos(th), Math.sin(a), Math.cos(a) * Math.sin(th)));
  }
  const globeGeometry = new THREE.BufferGeometry();
  globeGeometry.setAttribute("position", new THREE.Float32BufferAttribute(globePoints, 3));
  const globe = new THREE.LineSegments(
    globeGeometry,
    new THREE.LineBasicMaterial({
      color: 0x8f9ac2,
      transparent: true,
      opacity: 0.075,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  group.add(globe);

  // One brighter tilted orbit ring for depth.
  const orbitPoints: number[] = [];
  for (let i = 0; i < 256; i++) {
    const a = (i / 256) * Math.PI * 2;
    const b = ((i + 1) / 256) * Math.PI * 2;
    orbitPoints.push(Math.cos(a) * 1.18, 0, Math.sin(a) * 1.18, Math.cos(b) * 1.18, 0, Math.sin(b) * 1.18);
  }
  const orbitGeometry = new THREE.BufferGeometry();
  orbitGeometry.setAttribute("position", new THREE.Float32BufferAttribute(orbitPoints, 3));
  const orbit = new THREE.LineSegments(
    orbitGeometry,
    new THREE.LineBasicMaterial({
      color: 0xb9c2ea,
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  orbit.rotation.set(0.42, 0, 0.18);
  group.add(orbit);

  const rand = seeded("dust");
  const dustCount = light ? 260 : 600;
  const dust = new Float32Array(dustCount * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < dustCount; i++) {
    randomUnit(rand, v).multiplyScalar(Math.cbrt(rand()) * 1.35);
    dust.set([v.x, v.y, v.z], i * 3);
  }
  const dustGeometry = new THREE.BufferGeometry();
  dustGeometry.setAttribute("position", new THREE.BufferAttribute(dust, 3));
  const dustPoints = new THREE.Points(
    dustGeometry,
    new THREE.PointsMaterial({
      color: 0xaab4dd,
      size: 1.1,
      sizeAttenuation: false,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  group.add(dustPoints);

  let radius = 120;
  let target = 120;
  group.scale.setScalar(radius);

  return {
    group,
    setRadius(r) {
      target = r;
    },
    tick(time) {
      radius += (target - radius) * 0.04;
      group.scale.setScalar(radius);
      dustPoints.rotation.y = time * 0.012;
      orbit.rotation.y = time * 0.05;
    },
  };
}
