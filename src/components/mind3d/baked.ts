import * as THREE from "three";

/**
 * Materials whose shading was rendered offline in Blender (Cycles), then
 * looked up per pixel by surface direction. They look like a path-traced
 * render but cost one or two texture reads, so they stay smooth on phones.
 *
 * Each lighting set has a diffuse sphere (tinted by the memory's colour) and
 * a specular sphere (reflections and clear-coat highlights, added untinted).
 */
export type BakedLight = "studio" | "dark" | "soft";
export type BakedFinish = "gloss" | "satin";

const loader = new THREE.TextureLoader();
const cache = new Map<string, THREE.Texture>();

function matcap(name: string) {
  let texture = cache.get(name);
  if (!texture) {
    texture = loader.load(`/matcaps/${name}.webp`);
    texture.colorSpace = THREE.SRGBColorSpace;
    cache.set(name, texture);
  }
  return texture;
}

export interface BakedMaterial extends THREE.MeshMatcapMaterial {
  /** Live-lighting glow added on top of the baked shading. */
  glow: THREE.Color;
  /** How strong the baked reflections are (0 to about 1.5). */
  shine: { value: number };
}

export function bakedMaterial(
  color: THREE.ColorRepresentation,
  light: BakedLight,
  finish: BakedFinish,
  shine = 1,
): BakedMaterial {
  const material = new THREE.MeshMatcapMaterial({
    color,
    matcap: matcap(`${light}-diffuse`),
    // The renders are already display-ready, so skip tone mapping.
    toneMapped: false,
  }) as BakedMaterial;
  const glow = new THREE.Color(0x000000);
  const shineUniform = { value: shine };
  material.glow = glow;
  material.shine = shineUniform;
  const spec = matcap(`${light}-${finish}`);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.specMatcap = { value: spec };
    shader.uniforms.specStrength = shineUniform;
    shader.uniforms.glowColor = { value: glow };
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "uniform sampler2D matcap;",
        "uniform sampler2D matcap;\nuniform sampler2D specMatcap;\nuniform float specStrength;\nuniform vec3 glowColor;",
      )
      .replace(
        "vec3 outgoingLight = diffuseColor.rgb * matcapColor.rgb;",
        [
          "vec3 outgoingLight = diffuseColor.rgb * matcapColor.rgb;",
          "outgoingLight += texture2D( specMatcap, uv ).rgb * specStrength;",
          // A soft fresnel lift so the glow wraps the edge like light does.
          "float rim = pow( 1.0 - abs( dot( normal, viewDir ) ), 2.0 );",
          "outgoingLight += glowColor * ( 0.55 + rim * 0.9 );",
        ].join("\n"),
      );
  };
  material.customProgramCacheKey = () => `baked-${light}-${finish}`;
  return material;
}
