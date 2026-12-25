import * as THREE from "three";
import { Line2 } from "three/examples/jsm/lines/Line2.js";
import { LineGeometry } from "three/examples/jsm/lines/LineGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { createDotMaterial, trackDots, type DotMaterial } from "./materials";

/**
 * One stored connection = one string, drawn from one memory's surface to the
 * other's. Nothing decorative rides on it: it brightens, thickens and carries
 * a travelling light only while Maverick is actually using that connection.
 */

const SEGMENTS = 24;

/** How a string is drawn; comes from the map's look. */
export interface LinkLook {
  curve: "sag" | "straight" | "arc" | "dendrite" | "skyway" | "great" | "branch" | "flow" | "sweep";
  thread: string;
  threadMix: number;
  width: number;
  activeColor: string;
  additive: boolean;
  /** Golden-middle strings (the tower) vs an even blend. */
  bellyMix?: boolean;
  /** Stable per-link randomness (dendrite wander). */
  seed: number;
  /**
   * A soft key light from this direction (unit vector): each point of a
   * string is lit by which way it faces from the centre, so a mass of
   * threads gets a bright side and a deep shadow side, like a render.
   */
  light?: [number, number, number];
}

export interface LinkState {
  time: number;
  /** 0..1: how much of a newly made link is drawn. */
  grow: number;
  /** Resting visibility, 0..1 (dimmed when another memory is focused). */
  opacity: number;
  /** 0..1: how strongly the connection is in use right now. */
  active: number;
  /** Tapped or touching the focused memory. */
  selected: boolean;
}

export interface LinkString {
  object: THREE.Group;
  update(start: THREE.Vector3, end: THREE.Vector3, sourceR: number, targetR: number): void;
  animate(state: LinkState): void;
  setResolution(width: number, height: number): void;
  midpoint(out: THREE.Vector3): THREE.Vector3;
  /** A point along the string, 0 at the first memory, 1 at the second. */
  pointAt(t: number, out: THREE.Vector3): THREE.Vector3;
}

export function createLinkString(from: THREE.Color, to: THREE.Color, look: LinkLook, weight = 1): LinkString {
  const geometry = new LineGeometry();
  const positions = new Float32Array((SEGMENTS + 1) * 3);
  const colors = new Float32Array((SEGMENTS + 1) * 3);
  const c = new THREE.Color();
  // Strings blend from one memory's colour to the other's, drifting toward
  // the look's thread colour (most in the middle, for the tower).
  const thread = new THREE.Color(look.thread);
  for (let k = 0; k <= SEGMENTS; k++) {
    const t = k / SEGMENTS;
    c.copy(from).lerp(to, t).lerp(thread, look.bellyMix ? look.threadMix * Math.sin(Math.PI * t) : look.threadMix);
    colors.set([c.r, c.g, c.b], k * 3);
  }
  const activeTint = new THREE.Color(look.activeColor);
  const light = look.light ? new THREE.Vector3(...look.light).normalize() : null;
  geometry.setPositions(positions);
  geometry.setColors(colors);

  const baseWidth = look.width + Math.min(1, Math.max(0, weight - 1) * 0.25);
  const material = new LineMaterial({
    linewidth: baseWidth,
    vertexColors: true,
    transparent: true,
    opacity: 0.6,
    depthWrite: false,
    worldUnits: false,
    blending: look.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
  material.fog = true;
  const line = new Line2(geometry, material);
  line.frustumCulled = false;
  line.renderOrder = 1;
  line.raycast = () => undefined;

  // The light that runs along the string while it's in use.
  const pulseGeometry = new THREE.BufferGeometry();
  const pulsePos = new Float32Array(3);
  pulseGeometry.setAttribute("position", new THREE.BufferAttribute(pulsePos, 3).setUsage(THREE.DynamicDrawUsage));
  const pulseMaterial: DotMaterial = trackDots(createDotMaterial({ color: look.activeColor, size: 7, opacity: 0, additive: look.additive }));
  const pulse = new THREE.Points(pulseGeometry, pulseMaterial);
  pulse.frustumCulled = false;
  pulse.raycast = () => undefined;

  // Generous invisible tap target along the middle of the link.
  const hit = new THREE.Mesh(
    new THREE.CylinderGeometry(1, 1, 1, 6, 1, true),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }),
  );

  const object = new THREE.Group();
  object.add(line, pulse, hit);

  const p0 = new THREE.Vector3();
  const p1 = new THREE.Vector3();
  const p2 = new THREE.Vector3();
  const side = new THREE.Vector3();
  // Dendrites wander to one side by a stable, per-link amount.
  const wander = ((look.seed % 1000) / 1000 - 0.5) * 2;
  const tmp = new THREE.Vector3();
  const tmp2 = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  let grown = 1;

  const curve = (t: number, out: THREE.Vector3) => {
    const u = 1 - t;
    return out.copy(p0).multiplyScalar(u * u).addScaledVector(p1, 2 * u * t).addScaledVector(p2, t * t);
  };

  const write = () => {
    for (let k = 0; k <= SEGMENTS; k++) {
      // A link being drawn stops at its drawing front.
      curve(Math.min(k / SEGMENTS, grown), tmp);
      positions[k * 3] = tmp.x;
      positions[k * 3 + 1] = tmp.y;
      positions[k * 3 + 2] = tmp.z;
    }
    // Write straight into the line's buffer: no new arrays every frame.
    const start = geometry.attributes.instanceStart as THREE.InterleavedBufferAttribute;
    const data = start.data;
    const arr = data.array as Float32Array;
    for (let k = 0; k < SEGMENTS; k++) {
      arr[k * 6] = positions[k * 3];
      arr[k * 6 + 1] = positions[k * 3 + 1];
      arr[k * 6 + 2] = positions[k * 3 + 2];
      arr[k * 6 + 3] = positions[k * 3 + 3];
      arr[k * 6 + 4] = positions[k * 3 + 4];
      arr[k * 6 + 5] = positions[k * 3 + 5];
    }
    data.needsUpdate = true;
    if (light) {
      const colorData = (geometry.attributes.instanceColorStart as THREE.InterleavedBufferAttribute).data;
      const carr = colorData.array as Float32Array;
      // The string's ends sit on the mass's skin; anything deeper is in
      // the mass's own shadow (a cheap ambient occlusion).
      const skin = Math.max(
        1,
        Math.hypot(positions[0], positions[1], positions[2]),
        Math.hypot(positions[SEGMENTS * 3], positions[SEGMENTS * 3 + 1], positions[SEGMENTS * 3 + 2]),
      );
      for (let k = 0; k <= SEGMENTS; k++) {
        tmp.set(positions[k * 3], positions[k * 3 + 1], positions[k * 3 + 2]);
        const len = tmp.length();
        const facing = len > 0.001 ? tmp.dot(light) / len : 0;
        const occlusion = 0.22 + 0.78 * Math.pow(Math.min(1, len / skin), 1.8);
        // Wrapped lighting: soft falloff into a deep (not black) shadow.
        const shade = occlusion * (0.18 + 1.3 * Math.pow(Math.max(0, facing * 0.5 + 0.5), 2));
        for (const o of k < SEGMENTS ? [k * 6] : []) {
          carr[o] = colors[k * 3] * shade;
          carr[o + 1] = colors[k * 3 + 1] * shade;
          carr[o + 2] = colors[k * 3 + 2] * shade;
        }
        if (k > 0) {
          const o = (k - 1) * 6 + 3;
          carr[o] = colors[k * 3] * shade;
          carr[o + 1] = colors[k * 3 + 1] * shade;
          carr[o + 2] = colors[k * 3 + 2] * shade;
        }
      }
      colorData.needsUpdate = true;
    }
  };

  return {
    object,
    midpoint: (out) => curve(0.5, out),
    pointAt: (t, out) => curve(t, out),
    setResolution(width, height) {
      material.resolution.set(width, height);
    },
    update(start, end, sourceR, targetR) {
      // From surface to surface, so the string meets each memory cleanly.
      const dir = tmp2.copy(end).sub(start);
      const len = dir.length();
      dir.normalize();
      p0.copy(start).addScaledVector(dir, Math.min(sourceR, len * 0.45));
      p2.copy(end).addScaledVector(dir, -Math.min(targetR, len * 0.45));
      p1.copy(p0).add(p2).multiplyScalar(0.5);
      if (look.curve === "sag") {
        // Hangs a little, like thread.
        p1.y -= len * 0.12;
      } else if (look.curve === "arc") {
        // Bows outward, away from the map's centre, like a great-circle route.
        side.copy(p1);
        if (side.lengthSq() < 1) side.set(0, 1, 0);
        p1.addScaledVector(side.normalize(), len * 0.22);
      } else if (look.curve === "skyway") {
        // A high bridge between the two.
        p1.y = Math.max(p0.y, p2.y) + len * 0.45;
      } else if (look.curve === "great") {
        // Hugs the curve of the globe the two sit on.
        const r = (p0.length() + p2.length()) / 2;
        if (p1.lengthSq() > 1) p1.normalize().multiplyScalar(r * (1 + (len / Math.max(1, r)) * 0.32));
      } else if (look.curve === "branch") {
        // Rises from the lower memory and bends over, like a branch.
        side.copy(p1);
        side.y = 0;
        if (side.lengthSq() > 1) p1.addScaledVector(side.normalize(), len * 0.18);
        p1.y += len * 0.12;
      } else if (look.curve === "flow") {
        // Swings wide around the whole form, like a current.
        side.crossVectors(dir, up);
        if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
        side.normalize().applyAxisAngle(dir, wander * Math.PI);
        p1.addScaledVector(side, len * 1.1 + 40);
        tmp.copy(p1);
        if (tmp.lengthSq() > 1) p1.addScaledVector(tmp.normalize(), 30);
      } else if (look.curve === "sweep") {
        // Sweeps far out toward the rim, then back in.
        side.copy(p1);
        if (side.lengthSq() < 1) side.set(Math.cos(wander * 3), 0, Math.sin(wander * 3));
        side.y *= 0.3;
        // Out toward the great ring, further for longer connections.
        p1.addScaledVector(side.normalize(), len * 0.9 + 110);
      } else if (look.curve === "dendrite") {
        // Wanders off the straight line, like a nerve fibre.
        side.crossVectors(dir, up);
        if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
        side.normalize().applyAxisAngle(dir, wander * Math.PI);
        p1.addScaledVector(side, len * (0.12 + Math.abs(wander) * 0.12));
      }
      const a = curve(0.3, tmp);
      const b = curve(0.7, new THREE.Vector3());
      hit.position.copy(a).add(b).multiplyScalar(0.5);
      hit.scale.set(Math.max(4, len * 0.03), Math.max(1, a.distanceTo(b)), Math.max(4, len * 0.03));
      hit.quaternion.setFromUnitVectors(up, b.sub(a).normalize());
      write();
    },
    animate({ time, grow, opacity, active, selected }) {
      if (Math.abs(grow - grown) > 1e-4) {
        grown = grow;
        write();
      }
      const on = Math.max(active, selected ? 0.6 : 0);
      material.opacity += (Math.min(1, opacity + on) - material.opacity) * 0.15;
      // In use: a little thicker and warm gold, bright enough to stand out
      // but never a blown-out beam.
      material.linewidth = baseWidth * (1 + on * 0.7);
      material.color.setRGB(1, 1, 1).lerp(activeTint, on * 0.85).multiplyScalar(1 + on * (look.additive ? 0.45 : 0.3));
      // The light runs from the first memory to the second, again and again.
      const u = pulseMaterial.uniforms.uOpacity;
      u.value += (active * 0.95 - u.value) * 0.2;
      if (u.value > 0.01) {
        curve(((time * 0.9) % 1) * grown, tmp);
        pulsePos[0] = tmp.x;
        pulsePos[1] = tmp.y;
        pulsePos[2] = tmp.z;
        pulseGeometry.attributes.position.needsUpdate = true;
      }
    },
  };
}
