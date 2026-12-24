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
export type LinkStyle = "tower" | "network";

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

export function createLinkString(from: THREE.Color, to: THREE.Color, style: LinkStyle, weight = 1): LinkString {
  const tower = style === "tower";
  const geometry = new LineGeometry();
  const positions = new Float32Array((SEGMENTS + 1) * 3);
  const colors = new Float32Array((SEGMENTS + 1) * 3);
  const c = new THREE.Color();
  // Tower strings turn golden toward their middle; network strings are drawn
  // in a warm thread colour between the two memories' colours.
  const thread = new THREE.Color(tower ? "#e2cf6a" : "#e8b8a8");
  for (let k = 0; k <= SEGMENTS; k++) {
    const t = k / SEGMENTS;
    c.copy(from).lerp(to, t).lerp(thread, tower ? 0.5 * Math.sin(Math.PI * t) : 0.35);
    colors.set([c.r, c.g, c.b], k * 3);
  }
  geometry.setPositions(positions);
  geometry.setColors(colors);

  const baseWidth = (tower ? 1.1 : 1.3) + Math.min(1, Math.max(0, weight - 1) * 0.25);
  const material = new LineMaterial({
    linewidth: baseWidth,
    vertexColors: true,
    transparent: true,
    opacity: 0.6,
    depthWrite: false,
    worldUnits: false,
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
  const pulseMaterial: DotMaterial = trackDots(createDotMaterial({ color: "#fff6ec", size: 7, opacity: 0 }));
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
      // Tower strings hang a little, like thread; network strings are taut.
      if (tower) p1.y -= len * 0.12;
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
      material.linewidth = baseWidth * (1 + on * 2.4);
      // In use, the string glows warm gold and much brighter than the rest.
      material.color.setRGB(1 + on * 2.2, 1 + on * 1.7, 1 + on * 0.7);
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
