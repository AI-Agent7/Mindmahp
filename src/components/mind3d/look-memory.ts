import * as THREE from "three";
import type { MindNode } from "@/lib/mind/types";
import { lookColor, type Look } from "./looks";
import { createMemoryVisual, hitTarget, pinRing, selectionRing, type MemoryVisual } from "./memory";
import { getGlowTexture, seeded } from "./visuals";
import { bakedMaterial } from "./baked";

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
    case "fan":
      return fan(node, radius, look);
    case "heat":
      return heat(node, radius, look);
    case "tip":
      return tip(node, radius, look);
    case "tuft":
      return tuft(node, radius, look);
    case "speckle":
      return speckle(node, radius, look);
    case "cross":
      return cross(node, radius, look);
    case "riser":
      return riser(node, radius, look);
    case "field":
      return fieldPick(radius);
    default:
      return glossy(node, radius, look, light);
  }
}

function canvasTexture(size: number, draw: (ctx: CanvasRenderingContext2D, size: number) => void) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  draw(canvas.getContext("2d")!, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** A simple visual whose parts all fade together; used by the newer styles. */
/**
 * How crowded the map is: glows and pools that add their light together are
 * dimmed as memories multiply, so a big street map stays a field of single
 * points and strings instead of burning out into one yellow glow.
 */
let crowd = 1;
export function setMemoryCrowd(count: number) {
  crowd = Math.min(1, Math.max(0.2, Math.sqrt(25 / Math.max(1, count))));
}
export const memoryCrowd = () => crowd;

function simple(
  group: THREE.Group,
  radius: number,
  node: NodeInfo,
  look: Look,
  parts: { material: THREE.Material & { opacity: number; color?: THREE.Color }; base: number; color?: THREE.Color; crowded?: boolean }[],
  extra?: (s: { alpha: number; active: number; time: number; group: THREE.Group }) => void,
): MemoryVisual {
  const end = finish(group, radius, node, look, look.lightTheme ? 0x1c1917 : 0xffffff);
  const activeColor = new THREE.Color(look.activeColor);
  for (const p of parts) p.material.transparent = true;
  return {
    group,
    radius,
    facetCount: 0,
    animate({ alpha, active, selected, time }) {
      const pulse = pulseOf(active, time);
      for (const p of parts) {
        p.material.opacity = Math.min(1, alpha * (p.base * (p.crowded ? crowd : 1) + active * 0.3));
        if (p.color && p.material.color) p.material.color.copy(p.color).lerp(activeColor, active * (0.6 + pulse * 0.3));
      }
      extra?.({ alpha, active, time, group });
      end.update(alpha, active, selected, time);
    },
  };
}

/** A flat fan disc lying on the sphere's skin, with a little tuft growing out of it. */
function fan(node: NodeInfo, radius: number, look: Look): MemoryVisual {
  const color = new THREE.Color(lookColor(look, node.importance));
  const rand = seeded(node.id);
  const group = new THREE.Group();
  const holder = new THREE.Group();
  group.add(holder);
  const tex = canvasTexture(256, (ctx, n) => {
    const c = n / 2;
    ctx.translate(c, c);
    const spokes = 70 + Math.floor(rand() * 40);
    for (let i = 0; i < spokes; i++) {
      const a = (i / spokes) * Math.PI * 2 + rand() * 0.05;
      const r = c * (0.55 + rand() * 0.45);
      ctx.strokeStyle = `rgba(255,255,255,${0.35 + rand() * 0.5})`;
      ctx.lineWidth = 1 + rand() * 1.2;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      ctx.stroke();
    }
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, c * 0.4);
    g.addColorStop(0, "rgba(255,255,255,0.9)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, c * 0.4, 0, Math.PI * 2);
    ctx.fill();
  });
  const discMaterial = new THREE.MeshBasicMaterial({
    map: tex,
    color,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  const disc = new THREE.Mesh(new THREE.CircleGeometry(radius * 2.4, 48), discMaterial);
  holder.add(disc);
  // The tuft: a few short stalks standing up off the disc, like coral.
  const tuftMaterial = new THREE.MeshBasicMaterial({ color: color.clone().lerp(new THREE.Color("#fef08a"), 0.4) });
  const stalks = 5 + Math.floor(rand() * 4);
  for (let i = 0; i < stalks; i++) {
    const h = radius * (0.8 + rand() * 1.3);
    const stalk = new THREE.Mesh(new THREE.ConeGeometry(radius * 0.18, h, 5), tuftMaterial);
    stalk.rotation.x = Math.PI / 2 + (rand() - 0.5) * 0.9;
    stalk.rotation.y = (rand() - 0.5) * 0.9;
    stalk.position.set((rand() - 0.5) * radius * 0.9, (rand() - 0.5) * radius * 0.9, h / 2);
    holder.add(stalk);
  }
  const z = new THREE.Vector3(0, 0, 1);
  const out = new THREE.Vector3();
  return simple(
    group,
    radius,
    node,
    look,
    [
      { material: discMaterial, base: 0.9, color },
      { material: tuftMaterial, base: 1 },
    ],
    ({ group: g }) => {
      // Lie flat on the sphere: face straight out from its centre.
      out.copy(g.position);
      if (out.lengthSq() > 1) holder.quaternion.setFromUnitVectors(z, out.normalize());
    },
  );
}

/** A soft, solid blob in heat colours; neighbours melt into one form. */
function heat(node: NodeInfo, radius: number, look: Look): MemoryVisual {
  const color = new THREE.Color(lookColor(look, node.importance));
  const group = new THREE.Group();
  // Wax-like heat blob: Blender-baked studio shading over the heat colour.
  const material = bakedMaterial(color.clone().multiplyScalar(1.35), "studio", "satin", 0.7);
  group.add(new THREE.Mesh(new THREE.SphereGeometry(radius * 1.9, 40, 28), material));
  const glow = glowSprite(color, radius * 6, 0.18);
  group.add(glow.sprite);
  return simple(group, radius, node, look, [
    { material, base: 1, color },
    { material: glow.material, base: 0.18 },
  ]);
}

/** A bright point at the tip of a spike. */
function tip(node: NodeInfo, radius: number, look: Look): MemoryVisual {
  const color = new THREE.Color(lookColor(look, node.importance));
  const group = new THREE.Group();
  const coreMaterial = new THREE.MeshBasicMaterial({ color: color.clone().lerp(new THREE.Color("#ffffff"), 0.5) });
  group.add(new THREE.Mesh(new THREE.SphereGeometry(radius * 0.45, 16, 12), coreMaterial));
  const glow = glowSprite(color, radius * 2.6, 0.6);
  group.add(glow.sprite);
  return simple(group, radius, node, look, [
    { material: coreMaterial, base: 1 },
    { material: glow.material, base: 0.6, color },
  ]);
}

/** A patch of fine blue speckles. */
function speckle(node: NodeInfo, radius: number, look: Look): MemoryVisual {
  const color = new THREE.Color(lookColor(look, node.importance));
  const rand = seeded(node.id);
  const group = new THREE.Group();
  const tex = canvasTexture(256, (ctx, n) => {
    const c = n / 2;
    for (let i = 0; i < 1400; i++) {
      // Denser in the middle, ragged at the edge.
      const a = rand() * Math.PI * 2;
      const r = Math.pow(rand(), 0.8) * c * (0.75 + 0.25 * Math.sin(a * 3 + rand()));
      ctx.fillStyle = `rgba(255,255,255,${0.25 + rand() * 0.75})`;
      const d = 0.8 + rand() * 1.8;
      ctx.fillRect(c + Math.cos(a) * r, c + Math.sin(a) * r, d, d);
    }
  });
  const material = new THREE.SpriteMaterial({ map: tex, color, transparent: true, depthWrite: false });
  const patch = new THREE.Sprite(material);
  patch.scale.setScalar(radius * 5.6);
  patch.material.rotation = rand() * Math.PI;
  patch.raycast = () => undefined;
  group.add(patch);
  return simple(group, radius, node, look, [{ material, base: 0.95, color }]);
}

/**
 * A tuft of fine grey fibres pulled out into sharp points around a patch of
 * blue speckle: the thread-mass look. Fibres are lit from the look's key
 * light (bright on one side, deep shadow on the other) and fade out at the
 * tips, so they read as tapered threads rather than lines.
 */
/**
 * One light for the whole thread mass: every fibre and speck is lit by
 * where it sits in the mass (bright on the key-light side, deep shadow on
 * the far side), so the mass reads as one solid, rendered form instead of
 * separate flat bursts. The canvas keeps the centre and size up to date.
 */
export const massLight = {
  uMassCenter: { value: new THREE.Vector3() },
  uMassRadius: { value: 100 },
  uMassLight: { value: new THREE.Vector3(-0.8, 0.45, 0.4).normalize() },
};

function massShade<M extends THREE.Material>(material: M): M {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, massLight);
    const sprite = !shader.vertexShader.includes("#include <project_vertex>");
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vMassPos;")
      .replace(
        sprite ? "#include <uv_vertex>" : "#include <project_vertex>",
        sprite
          ? "#include <uv_vertex>\n  vMassPos = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;"
          : "#include <project_vertex>\n  vMassPos = (modelMatrix * vec4(transformed, 1.0)).xyz;",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        "#include <common>\nvarying vec3 vMassPos;\nuniform vec3 uMassCenter;\nuniform float uMassRadius;\nuniform vec3 uMassLight;",
      )
      .replace(
        sprite ? "#include <map_fragment>" : "#include <color_fragment>",
        `${sprite ? "#include <map_fragment>" : "#include <color_fragment>"}
  vec3 massRel = (vMassPos - uMassCenter) / max(uMassRadius, 1.0);
  float massSide = clamp(dot(massRel, uMassLight), -1.0, 1.0);
  diffuseColor.rgb *= clamp(0.55 + 0.95 * massSide, 0.1, 1.45);`,
      );
  };
  material.customProgramCacheKey = () => "mass-shade-v2";
  return material;
}

let roundDot: THREE.Texture | null = null;
/** A small soft round dot, so specks read as grains rather than squares. */
function getRoundDot() {
  roundDot ??= canvasTexture(32, (ctx, n) => {
    const g = ctx.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.55, "rgba(255,255,255,0.9)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, n, n);
  });
  return roundDot;
}

function tuft(node: NodeInfo, radius: number, look: Look): MemoryVisual {
  const color = new THREE.Color(lookColor(look, node.importance));
  const rand = seeded(`${node.id}:tuft`);
  const group = new THREE.Group();
  const light = new THREE.Vector3(...(look.light ?? [-0.8, 0.45, 0.4])).normalize();
  // Roots pick up a little of the memory's own colour, so each tuft is its own.
  const thread = new THREE.Color(look.thread).lerp(color, 0.12);
  const bg = new THREE.Color(look.background);
  // Many fine, soft threads that pile up into a white volume where they
  // cross (like the reference), each a gently curved line that is lit on
  // the side facing the light and melts into the background at its tip.
  const count = 260 + Math.round(node.importance * 50);
  const SEG = 4;
  const positions = new Float32Array(count * SEG * 6);
  const colors = new Float32Array(count * SEG * 6);
  const dir = new THREE.Vector3();
  const curl = new THREE.Vector3();
  const root = new THREE.Vector3();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const ca = new THREE.Color();
  const cb = new THREE.Color();
  // Most fibres lean one way, like threads drawn to a point.
  const lean = new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize();
  const point = (t: number, len: number, out: THREE.Vector3) =>
    out.copy(root).addScaledVector(dir, len * t).addScaledVector(curl, len * 0.16 * t * t);
  let o = 0;
  for (let i = 0; i < count; i++) {
    dir.set(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize();
    dir.lerp(lean, rand() * 0.55).normalize();
    // A few long strays reach well past the rest.
    const stray = rand() < 0.12;
    const len = radius * (stray ? 6 + rand() * 5 : 1.4 + Math.pow(rand(), 1.8) * 6);
    curl.set(rand() - 0.5, rand() - 0.5, rand() - 0.5).cross(dir).normalize();
    root.copy(dir).multiplyScalar(radius * 0.3 * rand());
    const facing = dir.dot(light) * 0.5 + 0.5;
    const shade = (0.25 + 1.05 * Math.pow(facing, 1.5)) * (stray ? 0.75 : 1) * (0.8 + rand() * 0.4);
    for (let k = 0; k < SEG; k++) {
      const t0 = k / SEG;
      const t1 = (k + 1) / SEG;
      point(t0, len, a);
      point(t1, len, b);
      ca.copy(thread).multiplyScalar(shade).lerp(bg, Math.pow(t0, 1.3) * 0.95);
      cb.copy(thread).multiplyScalar(shade).lerp(bg, Math.pow(t1, 1.3) * 0.95);
      positions.set([a.x, a.y, a.z, b.x, b.y, b.z], o);
      colors.set([ca.r, ca.g, ca.b, cb.r, cb.g, cb.b], o);
      o += 6;
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  const fibreMaterial = massShade(new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false }));
  const fibres = new THREE.LineSegments(geometry, fibreMaterial);
  fibres.raycast = () => undefined;
  group.add(fibres);
  // The soft body where countless threads overlap: a pale haze, bright on
  // the lit side of the mass and a deep shadow on the far side.
  const hazeMaterial = massShade(
    new THREE.SpriteMaterial({ map: getGlowTexture(), color: "#d4d7de", transparent: true, opacity: 0.38, depthWrite: false }),
  );
  const haze = new THREE.Sprite(hazeMaterial);
  haze.scale.setScalar(radius * 11);
  haze.renderOrder = -1;
  haze.raycast = () => undefined;
  group.add(haze);

  // The memory itself: a 3D cloud of blue specks in a lumpy blob around its
  // heart, lit and shadowed with the rest of the mass, so every memory is a
  // clear patch of colour wherever it sits.
  const specks = 520 + node.importance * 90;
  const sp = new Float32Array(specks * 3);
  const sc = new Float32Array(specks * 3);
  const lumps = Array.from({ length: 3 }, () =>
    new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).multiplyScalar(radius * 1.6),
  );
  const v = new THREE.Vector3();
  const c = new THREE.Color();
  const deep = color.clone().multiplyScalar(0.45);
  const bright = color.clone().lerp(new THREE.Color("#ffffff"), 0.35).multiplyScalar(1.25);
  for (let i = 0; i < specks; i++) {
    const lump = lumps[i % lumps.length];
    v.set(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize().multiplyScalar(radius * 1.6 * Math.pow(rand(), 0.6));
    if (i % 4 !== 0) v.add(lump).multiplyScalar(0.8);
    sp.set([v.x, v.y, v.z], i * 3);
    c.copy(deep).lerp(bright, rand());
    sc.set([c.r, c.g, c.b], i * 3);
  }
  const speckGeometry = new THREE.BufferGeometry();
  speckGeometry.setAttribute("position", new THREE.BufferAttribute(sp, 3));
  speckGeometry.setAttribute("color", new THREE.BufferAttribute(sc, 3));
  const speckMaterial = massShade(
    new THREE.PointsMaterial({ map: getRoundDot(), size: 3, sizeAttenuation: false, vertexColors: true, transparent: true, depthWrite: false }),
  );
  const cloud = new THREE.Points(speckGeometry, speckMaterial);
  cloud.raycast = () => undefined;
  group.add(cloud);
  // A soft coloured glow at the heart, so the memory reads first.
  const heart = glowSprite(color, radius * 4.2, 0.5);
  group.add(heart.sprite);
  // A soft dark halo behind it, so it sits in its own shadow.
  const shadow = glowSprite(0x000000, radius * 8, 0.4, false);
  shadow.sprite.renderOrder = -1;
  group.add(shadow.sprite);
  return simple(group, radius, node, look, [
    { material: speckMaterial, base: 1, color: new THREE.Color(0xffffff) },
    { material: fibreMaterial, base: 0.85, color: new THREE.Color(0xffffff) },
    { material: hazeMaterial, base: 0.38, color: new THREE.Color("#d4d7de") },
    { material: heart.material, base: 0.5, color },
    { material: shadow.material, base: 0.4 },
  ]);
}

/** A survey cross with a small ring, always facing you. */
function cross(node: NodeInfo, radius: number, look: Look): MemoryVisual {
  const color = new THREE.Color(lookColor(look, node.importance));
  const group = new THREE.Group();
  const tex = canvasTexture(128, (ctx, n) => {
    const c = n / 2;
    ctx.strokeStyle = "white";
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(c, 14);
    ctx.lineTo(c, n - 14);
    ctx.moveTo(14, c);
    ctx.lineTo(n - 14, c);
    ctx.stroke();
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(c, c, n * 0.2, 0, Math.PI * 2);
    ctx.stroke();
  });
  const material = new THREE.SpriteMaterial({ map: tex, color, transparent: true, depthWrite: false });
  const mark = new THREE.Sprite(material);
  mark.scale.setScalar(radius * 3);
  mark.raycast = () => undefined;
  group.add(mark);
  return simple(group, radius, node, look, [{ material, base: 1, color }]);
}

/** A point held up on a thin line from the ground (the canvas sets the line's length). */
function riser(node: NodeInfo, radius: number, look: Look): MemoryVisual {
  const color = new THREE.Color(lookColor(look, node.importance));
  const group = new THREE.Group();
  const coreMaterial = bakedMaterial(color.clone().lerp(new THREE.Color("#ffffff"), 0.25).multiplyScalar(1.4), "dark", "gloss", 1);
  group.add(new THREE.Mesh(new THREE.SphereGeometry(radius * 0.6, 32, 20), coreMaterial));
  const glow = glowSprite(color, radius * 3, 0.45);
  group.add(glow.sprite);
  const stemGeometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, -1, 0)]);
  const stemMaterial = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.55, depthWrite: false });
  const stem = new THREE.Line(stemGeometry, stemMaterial);
  stem.name = "stem";
  stem.frustumCulled = false;
  stem.raycast = () => undefined;
  group.add(stem);
  // A small mark where it meets the ground.
  const footMaterial = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.6, side: THREE.DoubleSide, depthWrite: false });
  const foot = new THREE.Mesh(new THREE.RingGeometry(radius * 0.5, radius * 0.75, 20), footMaterial);
  foot.rotation.x = -Math.PI / 2;
  foot.name = "foot";
  // A pool of its light on the street below, like a lamp on a map.
  const poolMaterial = new THREE.MeshBasicMaterial({
    map: getGlowTexture(),
    color,
    transparent: true,
    opacity: 0.32,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const pool = new THREE.Mesh(new THREE.PlaneGeometry(radius * 9, radius * 9), poolMaterial);
  pool.raycast = () => undefined;
  foot.add(pool);
  group.add(foot);
  return simple(group, radius, node, look, [
    { material: coreMaterial, base: 1, color: coreMaterial.color.clone() },
    { material: glow.material, base: 0.45, color, crowded: true },
    { material: stemMaterial, base: 0.55, color, crowded: true },
    { material: footMaterial, base: 0.6, crowded: true },
    { material: poolMaterial, base: 0.32, color, crowded: true },
  ]);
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
      // Street: a tight halo, so a lit memory reads as a point of light,
      // not a blown-out flare over its neighbours.
      const tight = look.node === "riser";
      glow.material.opacity = alpha * active * (look.lightTheme ? 0.45 : tight ? 0.4 + pulse * 0.15 : 0.75 + pulse * 0.25);
      glow.sprite.scale.setScalar(radius * (tight ? 2.4 + active * 0.6 + pulse * 0.3 : 4.5 + active * 1.5 + pulse * 0.6));
    },
  };
}

/** A lit, glossy sphere (helix beads, planets). */
function glossy(node: NodeInfo, radius: number, look: Look, light: boolean): MemoryVisual {
  const color = new THREE.Color(lookColor(look, node.importance));
  const group = new THREE.Group();
  // Clear-coated ceramic, shaded from a Blender Cycles render.
  const material = bakedMaterial(color.clone().multiplyScalar(light ? 1.05 : 1.25), light ? "soft" : "dark", "gloss", light ? 0.8 : 1);
  const activeColor = new THREE.Color(look.activeColor);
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
      material.glow.copy(activeColor).multiplyScalar(active * (0.7 + pulse * 0.4) + (selected ? 0.1 : 0));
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
  // Glazed ink bead, shaded from a Blender Cycles render (soft room light).
  const material = bakedMaterial(color, "soft", "satin", 0.85);
  const activeColor = new THREE.Color(look.activeColor);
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
      material.glow.copy(activeColor).multiplyScalar(active * (0.5 + pulse * 0.3));
      offset.copy(toCamera).multiplyScalar(-radius * 1.2);
      offset.y -= radius * 0.6;
      shadow.sprite.position.copy(offset);
      shadow.material.opacity = alpha * 0.22;
      end.update(alpha, active, selected, time);
    },
  };
}

// The fibre field draws every memory itself; each memory keeps only an
// invisible sphere so it can still be tapped. Shared and never drawn, so
// nothing is uploaded to the GPU per memory.
const pickGeometry = new THREE.SphereGeometry(1, 8, 6);
const pickMaterial = new THREE.MeshBasicMaterial({ visible: false });
function fieldPick(radius: number): MemoryVisual {
  const group = new THREE.Group();
  const mesh = new THREE.Mesh(pickGeometry, pickMaterial);
  // Generous, so a peak is easy to hit with a finger.
  mesh.scale.setScalar(Math.max(radius, 6));
  // Hidden objects are skipped by the renderer (no GPU upload at all) but
  // still hit by the tap raycaster.
  mesh.visible = false;
  group.add(mesh);
  return { group, radius, facetCount: 0, animate() {} };
}
