import * as THREE from "three";

/**
 * Shared shaders. All of them take part in the scene's fog, so things further
 * away recede into the dark: the depth that makes a few memories read as 3D.
 */

const withFog = (uniforms: Record<string, THREE.IUniform>) =>
  THREE.UniformsUtils.merge([THREE.UniformsLib.fog, uniforms]);

/**
 * Round, soft-edged points sized in screen pixels (times the pixel ratio),
 * so dust and beads are fine dots, not the square blocks of PointsMaterial.
 * Each point may carry its own `size` and `alpha`.
 */
export function createDotMaterial({
  color,
  size,
  opacity,
  additive = true,
  attenuate = false,
}: {
  color: THREE.ColorRepresentation;
  size: number;
  opacity: number;
  additive?: boolean;
  /** Shrink with distance (true) or stay the same size on screen (false). */
  attenuate?: boolean;
}) {
  return new THREE.ShaderMaterial({
    uniforms: withFog({
      uColor: { value: new THREE.Color(color) },
      uSize: { value: size },
      uOpacity: { value: opacity },
      uPixelRatio: { value: 1 },
      uAttenuate: { value: attenuate ? 1 : 0 },
    }),
    vertexShader: /* glsl */ `
      attribute float size;
      attribute float alpha;
      uniform float uSize;
      uniform float uPixelRatio;
      uniform float uAttenuate;
      varying float vAlpha;
      #include <fog_pars_vertex>
      void main() {
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        float s = uSize * (size > 0.0 ? size : 1.0) * uPixelRatio;
        if (uAttenuate > 0.5) s *= 260.0 / max(1.0, -mvPosition.z);
        gl_PointSize = max(1.0, s);
        vAlpha = alpha > 0.0 ? alpha : 1.0;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying float vAlpha;
      #include <fog_pars_fragment>
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        float a = smoothstep(1.0, 0.55, d) * uOpacity * vAlpha;
        if (a < 0.003) discard;
        gl_FragColor = vec4(uColor, a);
        #include <fog_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    fog: true,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
}
export type DotMaterial = ReturnType<typeof createDotMaterial>;

/** Every dot material made, so the pixel ratio can be kept in step. */
const dotMaterials = new Set<WeakRef<DotMaterial>>();
let currentPixelRatio = 1;
export function trackDots(material: DotMaterial) {
  material.uniforms.uPixelRatio.value = currentPixelRatio;
  dotMaterials.add(new WeakRef(material));
  return material;
}
export function setDotPixelRatio(ratio: number) {
  currentPixelRatio = ratio;
  for (const ref of dotMaterials) {
    const m = ref.deref();
    if (m) m.uniforms.uPixelRatio.value = ratio;
    else dotMaterials.delete(ref);
  }
}

/**
 * A shaded, slightly translucent body for a tower memory: lit from the upper
 * left of the view, dark on its far side, with a thin bright rim. It gives the
 * wireframe something solid to sit on.
 */
export function createBodyMaterial(color: THREE.Color) {
  return new THREE.ShaderMaterial({
    uniforms: withFog({
      uColor: { value: color.clone() },
      uOpacity: { value: 1 },
      uGlow: { value: 0 },
    }),
    vertexShader: /* glsl */ `
      varying vec3 vNormal;
      varying vec3 vView;
      #include <fog_pars_vertex>
      void main() {
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalize(normalMatrix * normal);
        vView = normalize(-mvPosition.xyz);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uGlow;
      varying vec3 vNormal;
      varying vec3 vView;
      #include <fog_pars_fragment>
      void main() {
        vec3 n = normalize(vNormal);
        vec3 l = normalize(vec3(-0.45, 0.7, 0.55));
        float diffuse = max(dot(n, l), 0.0);
        float wrap = max(dot(n, l) * 0.5 + 0.5, 0.0);
        float rim = pow(1.0 - max(dot(n, vView), 0.0), 3.0);
        vec3 h = normalize(l + vView);
        float spec = pow(max(dot(n, h), 0.0), 48.0);
        vec3 c = uColor * (0.035 + 0.13 * wrap + 0.3 * diffuse) + uColor * rim * 0.42 + vec3(spec * 0.16);
        c += uColor * uGlow * 0.6;
        gl_FragColor = vec4(c, uOpacity * (0.88 + rim * 0.12));
        #include <fog_fragment>
      }
    `,
    transparent: true,
    fog: true,
  });
}

/**
 * Fine wireframe lines whose brightness follows which way they face: the near
 * side of a sphere is crisp, the far side faint, like the reference drawings.
 */
export function createWireMaterial(color: THREE.Color, opacity: number) {
  return new THREE.ShaderMaterial({
    uniforms: withFog({
      uColor: { value: color.clone() },
      uOpacity: { value: opacity },
    }),
    vertexShader: /* glsl */ `
      varying float vFacing;
      #include <fog_pars_vertex>
      void main() {
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vec3 n = normalize(normalMatrix * normalize(position));
        vFacing = dot(n, normalize(-mvPosition.xyz));
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying float vFacing;
      #include <fog_pars_fragment>
      void main() {
        float a = uOpacity * mix(0.12, 1.0, smoothstep(-0.2, 0.6, vFacing));
        gl_FragColor = vec4(uColor, a);
        #include <fog_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    fog: true,
    blending: THREE.AdditiveBlending,
  });
}

/** Plain fine lines that fade into the fog. */
export function createHairMaterial(color: THREE.ColorRepresentation, opacity: number, additive = true) {
  return new THREE.LineBasicMaterial({
    color,
    transparent: true,
    opacity,
    depthWrite: false,
    fog: true,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
}
