import * as THREE from "three";
import type { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";

/**
 * A camera-lens finish, like a rendered still: the corners fall off softly and
 * a fine, still grain breaks up flat gradients. Runs after tone mapping, in
 * one cheap full-screen pass.
 */
const LensShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    vignette: { value: 0.35 },
    grain: { value: 0.035 },
    aspect: { value: 1 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float vignette;
    uniform float grain;
    uniform float aspect;
    varying vec2 vUv;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec4 color = texture2D(tDiffuse, vUv);
      vec2 d = (vUv - 0.5) * vec2(aspect, 1.0);
      float fall = smoothstep(0.35, 1.05, length(d) * 1.25);
      color.rgb *= 1.0 - fall * vignette;
      color.rgb += (hash(gl_FragCoord.xy) - 0.5) * grain;
      gl_FragColor = color;
    }
  `,
};

/**
 * How the map is drawn: at the screen's real pixel density, multisampled, then
 * tone mapped and converted to sRGB once at the end.
 *
 * force-graph builds its renderer at no more than 2 pixels per point and its
 * post-processing targets without multisampling, so on a 3x iPhone the scene
 * was drawn at two thirds of the screen's resolution with jagged edges, then
 * blurred up. This replaces both.
 */

/** Highest pixel density worth drawing at. iPhones are 3x. */
// Phones cap at 2x: at 3x the multisampled half-float buffers alone run to
// ~100 MB for a full-screen map, which iPhone Safari can kill the page over.
export const maxPixelRatio = () => {
  if (typeof window === "undefined") return 1;
  const touch = window.matchMedia?.("(pointer: coarse)").matches ?? false;
  return Math.min(touch ? 2 : 3, window.devicePixelRatio || 1);
};

export interface Pipeline {
  bloom: UnrealBloomPass | null;
  setPixelRatio(ratio: number): void;
  /** What is really being drawn, for checks: canvas buffer and every target. */
  measure(): { canvas: [number, number]; targets: { w: number; h: number; samples: number }[]; ratio: number };
  dispose(): void;
}

export function setupPipeline(
  renderer: THREE.WebGLRenderer,
  composer: EffectComposer,
  options: {
    bloom: null | { strength: number; radius: number; threshold: number };
    exposure: number;
    /** Neutral keeps paper white (ACES greys it); for light looks. */
    tone?: "aces" | "neutral";
    /** Corner falloff and film grain strength; null for none. */
    lens?: null | { vignette: number; grain: number };
  },
): Pipeline {
  renderer.toneMapping = options.tone === "neutral" ? THREE.NeutralToneMapping : THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = options.exposure;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  // Multisampled, high-precision targets, so fine lines stay smooth and
  // faint, overlapping threads add up without banding.
  const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
  // The composer keeps this target (and a clone of it); it is not copied.
  composer.reset(target);

  const bloom = options.bloom
    ? new UnrealBloomPass(new THREE.Vector2(256, 256), options.bloom.strength, options.bloom.radius, options.bloom.threshold)
    : null;
  if (bloom) composer.addPass(bloom);
  const output = new OutputPass();
  composer.addPass(output);
  const lensOptions = options.lens === undefined ? { vignette: 0.35, grain: 0.03 } : options.lens;
  const lens = lensOptions ? new ShaderPass(LensShader) : null;
  if (lens && lensOptions) {
    lens.uniforms.vignette.value = lensOptions.vignette;
    lens.uniforms.grain.value = lensOptions.grain;
    composer.addPass(lens);
  }

  const setPixelRatio = (ratio: number) => {
    renderer.setPixelRatio(ratio);
    composer.setPixelRatio(ratio);
    const size = renderer.getSize(new THREE.Vector2());
    composer.setSize(size.x, size.y);
    if (lens) lens.uniforms.aspect.value = size.x / Math.max(1, size.y);
  };
  setPixelRatio(maxPixelRatio());

  return {
    bloom,
    setPixelRatio,
    measure() {
      const targets = [composer.renderTarget1, composer.renderTarget2].map((t) => ({
        w: t.width,
        h: t.height,
        samples: t.samples,
      }));
      const canvas = renderer.domElement;
      return { canvas: [canvas.width, canvas.height], targets, ratio: renderer.getPixelRatio() };
    },
    dispose() {
      if (bloom) {
        composer.removePass(bloom);
        bloom.dispose();
      }
      composer.removePass(output);
      output.dispose();
      if (lens) {
        composer.removePass(lens);
        lens.dispose();
      }
    },
  };
}
