import * as THREE from "three";
import type { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";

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
export const maxPixelRatio = () => Math.min(3, typeof window === "undefined" ? 1 : window.devicePixelRatio || 1);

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

  const setPixelRatio = (ratio: number) => {
    renderer.setPixelRatio(ratio);
    composer.setPixelRatio(ratio);
    const size = renderer.getSize(new THREE.Vector2());
    composer.setSize(size.x, size.y);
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
    },
  };
}
