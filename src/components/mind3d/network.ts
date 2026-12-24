import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { createDotMaterial, trackDots } from "./materials";
import { seeded } from "./visuals";

/**
 * The "network" view's studio: a charcoal backdrop with a soft vignette, a key
 * light that follows the camera, image-based reflections for gloss, and a few
 * fine motes for depth. After the lit network reference.
 */

export const NETWORK_BACKGROUND = "#19191c";

export interface NetworkAmbient {
  group: THREE.Group;
  tick(camera: THREE.Camera): void;
  dispose(): void;
}

function backdropTexture() {
  const w = 512;
  const h = 1024;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  const g = ctx.createRadialGradient(w * 0.5, h * 0.42, 0, w * 0.5, h * 0.5, h * 0.62);
  g.addColorStop(0, "#2d2d31");
  g.addColorStop(0.55, "#1d1d20");
  g.addColorStop(1, "#0e0e10");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  // A whisper of grain, so the gradient never bands.
  const img = ctx.getImageData(0, 0, w, h);
  const rand = seeded("backdrop");
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (rand() - 0.5) * 5;
    img.data[i] += n;
    img.data[i + 1] += n;
    img.data[i + 2] += n;
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createNetworkAmbient(scene: THREE.Scene, renderer: THREE.WebGLRenderer, light: boolean): NetworkAmbient {
  const group = new THREE.Group();

  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const env = pmrem.fromScene(room, 0.04).texture;
  room.dispose();
  const previousEnv = scene.environment;
  const previousEnvIntensity = scene.environmentIntensity;
  scene.environment = env;
  // Reflections for gloss, kept low so the key light does the shaping.
  scene.environmentIntensity = 0.35;

  const backdrop = backdropTexture();
  scene.background = backdrop;

  const hemi = new THREE.HemisphereLight(0xfff1e6, 0x111116, 0.05);
  group.add(hemi);
  const key = new THREE.DirectionalLight(0xffffff, 1.8);
  group.add(key);
  group.add(key.target);
  const fill = new THREE.DirectionalLight(0xffd9cc, 0.3);
  group.add(fill);
  group.add(fill.target);

  // Fine motes drifting in the room.
  const rand = seeded("network-motes");
  const count = light ? 260 : 520;
  const pos = new Float32Array(count * 3);
  const size = new Float32Array(count);
  const alpha = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const r = 120 + Math.pow(rand(), 0.6) * 420;
    const u = rand() * 2 - 1;
    const p = rand() * Math.PI * 2;
    const s = Math.sqrt(1 - u * u);
    pos.set([Math.cos(p) * s * r, u * r * 0.8, Math.sin(p) * s * r], i * 3);
    size[i] = 0.6 + Math.pow(rand(), 3) * 1.4;
    alpha[i] = 0.2 + rand() * 0.6;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute("size", new THREE.BufferAttribute(size, 1));
  geometry.setAttribute("alpha", new THREE.BufferAttribute(alpha, 1));
  const motes = new THREE.Points(geometry, trackDots(createDotMaterial({ color: 0xe9ddd2, size: 1.5, opacity: 0.35 })));
  motes.frustumCulled = false;
  motes.raycast = () => undefined;
  group.add(motes);

  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  return {
    group,
    tick(camera) {
      // Light from the upper left of wherever you are looking from.
      right.setFromMatrixColumn(camera.matrixWorld, 0);
      up.setFromMatrixColumn(camera.matrixWorld, 1);
      key.position.copy(camera.position).addScaledVector(right, -camera.position.length() * 2.2).addScaledVector(up, camera.position.length() * 1.6);
      fill.position.copy(camera.position).addScaledVector(right, camera.position.length() * 0.8).addScaledVector(up, -camera.position.length() * 0.2);
      motes.rotation.y += 0.0004;
    },
    dispose() {
      scene.environment = previousEnv;
      scene.environmentIntensity = previousEnvIntensity;
      env.dispose();
      pmrem.dispose();
      backdrop.dispose();
      geometry.dispose();
    },
  };
}
