import * as THREE from "three";
import { seeded } from "./visuals";

/**
 * The thread mass and the thought map are drawn as one field instead of one
 * object per memory: every memory is a sharp peak that a fan of fine
 * fibres pulls into, the fibres run inward into the body of the form (or
 * across to the memories it is really connected to), and each real
 * connection is one brighter string. The Mass adds clouds of blue specks.
 *
 * Built to run smoothly on a phone however big the mind gets:
 * - a fixed budget of fibres and specks, allocated once and shared out
 *   between memories by how much each matters, so 15 memories get rich
 *   tufts and 2,000 get a dense mass, at the same cost;
 * - four draw calls in all, positions worked out on the GPU from one small
 *   texture of memory positions (rewritten as the layout moves; the
 *   geometry is only rewritten when the graph changes, in place);
 * - shading from a key light fixed to the view, so one side is always in
 *   shadow like a studio photograph, with no lights or shadow maps.
 */

export type FieldStyle = "mass" | "thought";

export interface FieldNode {
  id: string;
  importance: number;
  degree: number;
  color: THREE.Color;
}

export interface FieldTrace {
  /** Index of the memory it drew on. */
  a: number;
  /** Stable id, so a thought keeps its place. */
  key: string;
}

export interface FieldEdge {
  a: number;
  b: number;
  weight: number;
}

const TEX = 64;
export const FIELD_MAX_NODES = TEX * TEX;
const ETEX_W = 128;
const ETEX_H = 64;
export const FIELD_MAX_EDGES = ETEX_W * ETEX_H;
/** Segments along each fibre and each connection string. */
const SEG = 6;
const EDGE_SEG = 14;

const common = /* glsl */ `
  precision highp float;
  precision highp int;
  precision highp sampler2D;
  uniform sampler2D uPos;
  uniform sampler2D uState;
  uniform sampler2D uColor;
  uniform vec3 uCenter;
  uniform float uBody;
  uniform vec3 uLight;
  uniform float uReach;
  vec4 nodeTex(sampler2D s, float i) {
    int k = int(i + 0.5);
    return texelFetch(s, ivec2(k % ${TEX}, k / ${TEX}), 0);
  }
  // Studio light fixed to the view: upper left lit, lower right and the far
  // side in shadow.
  float shadeAt(vec3 p) {
    vec3 n = p - uCenter;
    float len = length(n);
    vec3 nv = len > 1e-3 ? normalize(mat3(viewMatrix) * (n / len)) : vec3(0.0, 0.0, 1.0);
    float lam = smoothstep(-0.8, 0.95, dot(nv, uLight));
    vec4 pv = viewMatrix * vec4(p, 1.0);
    vec4 cv = viewMatrix * vec4(uCenter, 1.0);
    float back = clamp((cv.z - pv.z) / max(uBody, 1.0), -1.0, 1.5);
    // Deeper inside the form is a little darker too (soft self-shadowing).
    float inner = clamp(len / max(uBody, 1.0), 0.0, 1.0);
    return lam * mix(1.05, 0.4, clamp(back * 0.45 + 0.3, 0.0, 1.0)) * mix(0.72, 1.0, inner);
  }
  // Where a thought sits: in toward the middle of the form from the memory
  // it drew on, so every memory's thoughts fan in from a sharp point.
  // Each memory's thoughts gather in their own cloud across the form, so
  // its lines fan out from the memory to that cloud of blue points.
  vec3 hash3(float n) {
    return fract(sin(vec3(n * 12.9898, n * 78.233, n * 37.719)) * 43758.5453) * 2.0 - 1.0;
  }
  vec3 traceAt(vec3 A, float id, vec3 s, float d) {
    vec3 h = hash3(id + 1.0);
    vec3 cl = mix(A, uCenter, 1.05 + 0.45 * h.x) + normalize(h + 0.001) * uBody * 0.42;
    return cl + s * uBody * (0.05 + 0.22 * d);
  }
`;

const fibreVertex = /* glsl */ `
  ${common}
  attribute vec4 aRef;   // node a, node b (-1 = into the body), t, depth
  attribute vec4 aSeed;  // xyz offset, w tint
  uniform float uAlpha;
  uniform vec3 uActive;
  uniform float uGain;
  varying vec4 vCol;
  void main() {
    vec4 A = nodeTex(uPos, aRef.x);
    vec4 sa = nodeTex(uState, aRef.x);
    vec3 P = A.xyz;
    vec3 colA = nodeTex(uColor, aRef.x).rgb;
    vec3 colB = colA;
    float dim = sa.y;
    vec3 Q;
    vec3 C;
    if (aRef.y < -1.5) {
      // A thought's single straight line, from its memory to the thought.
      Q = traceAt(P, aRef.x, aSeed.xyz, aRef.w);
      vec3 p0 = mix(P, Q, aRef.z * sa.z);
      float sh0 = shadeAt(p0);
      vec3 lit0 = colA * (0.04 + 1.25 * pow(sh0, 1.3)) * (1.0 + 0.12 * aSeed.w);
      float a0 = uAlpha * (1.0 - 0.45 * aRef.z) * dim * uGain;
      lit0 = mix(lit0, uActive, sa.x);
      a0 = mix(a0, min(1.0, uAlpha * 3.0 + 0.2), sa.x);
      vCol = vec4(lit0, a0);
      gl_Position = projectionMatrix * viewMatrix * vec4(p0, 1.0);
      return;
    }
    if (aRef.y >= 0.0) {
      vec4 B = nodeTex(uPos, aRef.y);
      vec4 sb = nodeTex(uState, aRef.y);
      Q = B.xyz + aSeed.xyz * (B.w * 1.6 + uBody * 0.05);
      C = mix((P + Q) * 0.5, uCenter, 0.25 + 0.3 * abs(aSeed.x)) + aSeed.zxy * uBody * 0.06;
      colB = nodeTex(uColor, aRef.y).rgb;
      dim = min(dim, max(sb.y, 0.5 * dim));
    } else {
      float d = aRef.w;
      Q = mix(P, uCenter, d) + aSeed.xyz * uBody * (0.06 + 0.62 * d) * uReach;
      C = mix(P, Q, 0.32) + aSeed.zxy * uBody * 0.16 * uReach;
    }
    float t = aRef.z * sa.z;
    vec3 p = mix(mix(P, C, t), mix(C, Q, t), t);
    float sh = shadeAt(p);
    vec3 col = mix(colA, colB, aRef.z);
    vec3 lit = col * (0.05 + 1.2 * pow(sh, 1.35)) * (1.0 + 0.18 * aSeed.w);
    float a = uAlpha * (1.0 - 0.6 * aRef.z) * dim * uGain;
    // In use: the memory's fibres turn gold.
    lit = mix(lit, uActive * (0.8 + 0.4 * (1.0 - aRef.z)), sa.x);
    a = mix(a, min(1.0, uAlpha * 3.5 + 0.25) * (1.0 - 0.5 * aRef.z), sa.x);
    vCol = vec4(lit, a);
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }
`;

const lineFragment = /* glsl */ `
  precision highp float;
  varying vec4 vCol;
  void main() {
    if (vCol.a < 0.002) discard;
    gl_FragColor = vCol;
  }
`;

const edgeVertex = /* glsl */ `
  ${common}
  uniform sampler2D uEdge; // active, opacity, grow, selected
  uniform float uSag;
  attribute vec4 aRef;     // node a, node b, t, edge index
  attribute vec3 aSeed;
  uniform float uAlpha;
  uniform vec3 uActive;
  uniform vec3 uTint;
  uniform float uTintMix;
  varying vec4 vCol;
  void main() {
    int k = int(aRef.w + 0.5);
    vec4 es = texelFetch(uEdge, ivec2(k % ${ETEX_W}, k / ${ETEX_W}), 0);
    vec4 A = nodeTex(uPos, aRef.x);
    vec4 B = nodeTex(uPos, aRef.y);
    vec3 mid = (A.xyz + B.xyz) * 0.5;
    float span = distance(A.xyz, B.xyz);
    // A string sags a little toward the middle of the form, never straight.
    vec3 C = mix(mid, uCenter, 0.22 * uSag) + aSeed * span * 0.12 * uSag;
    float t = aRef.z;
    // A new string draws itself from one memory to the other.
    float tg = min(t, es.z);
    vec3 p = mix(mix(A.xyz, C, tg), mix(C, B.xyz, tg), tg);
    vec3 col = mix(nodeTex(uColor, aRef.x).rgb, nodeTex(uColor, aRef.y).rgb, t);
    col = mix(col, uTint, uTintMix);
    float sh = shadeAt(p);
    vec3 lit = col * (0.35 + 0.85 * sh);
    // Strings that cross the whole form are drawn fainter than local ones,
    // so a big mind keeps its fans readable.
    float a = uAlpha * es.y * (0.75 + 0.25 * sin(3.14159 * t)) * mix(1.0, 0.3, smoothstep(0.35, 1.4, span / max(uBody, 1.0)));
    float hot = max(es.x, es.w);
    lit = mix(lit, uActive * 1.2, hot);
    a = mix(a, 1.0, hot);
    vCol = vec4(lit, es.z > 0.001 ? a : 0.0);
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }
`;

const speckVertex = /* glsl */ `
  ${common}
  attribute vec4 aRef;  // node a, -, depth, size
  attribute vec4 aSeed; // xyz offset, w brightness
  uniform float uPR;
  uniform float uScale;
  uniform vec3 uLitCol;
  uniform vec3 uDarkCol;
  uniform vec3 uActive;
  varying vec4 vCol;
  void main() {
    vec4 A = nodeTex(uPos, aRef.x);
    vec4 sa = nodeTex(uState, aRef.x);
    float d = aRef.z * sa.z;
    vec3 p = aRef.y < -1.5
      ? mix(A.xyz, traceAt(A.xyz, aRef.x, aSeed.xyz, aRef.z), sa.z)
      : mix(A.xyz, uCenter, d) + aSeed.xyz * uBody * (0.04 + 0.35 * d) * sa.z * uReach;
    float sh = shadeAt(p);
    vec3 col = mix(uDarkCol, uLitCol, sh) * (0.85 + 0.3 * aSeed.w);
    col = mix(col, uActive, sa.x * 0.85);
    vCol = vec4(col, (0.55 + 0.45 * sh) * sa.y * step(0.02, sa.z));
    vec4 mv = viewMatrix * vec4(p, 1.0);
    gl_PointSize = clamp(aRef.w * uPR * uScale / max(1.0, -mv.z), (aRef.y < -1.5 ? 2.3 : 1.3) * uPR, 6.0 * uPR);
    gl_Position = projectionMatrix * mv;
  }
`;

const peakVertex = /* glsl */ `
  ${common}
  attribute float aIndex;
  attribute float aSize;
  uniform float uPR;
  uniform float uScale;
  uniform vec3 uActive;
  uniform vec3 uTip;
  uniform float uTipMix;
  varying vec4 vCol;
  varying float vHalo;
  void main() {
    vec4 A = nodeTex(uPos, aIndex);
    vec4 sa = nodeTex(uState, aIndex);
    vec3 col = mix(nodeTex(uColor, aIndex).rgb, uTip, uTipMix);
    float sh = shadeAt(A.xyz);
    col *= 0.55 + 0.65 * sh;
    float hot = max(sa.x, sa.w);
    col = mix(col, uActive * 1.3, hot);
    vHalo = hot;
    vCol = vec4(col, sa.y * smoothstep(0.0, 0.4, sa.z));
    vec4 mv = viewMatrix * vec4(A.xyz, 1.0);
    float size = aSize * (1.0 + 2.6 * hot) * sa.z;
    gl_PointSize = clamp(size * uPR * uScale / max(1.0, -mv.z), 2.0 * uPR, 40.0 * uPR);
    gl_Position = projectionMatrix * mv;
  }
`;

const dotFragment = /* glsl */ `
  precision highp float;
  varying vec4 vCol;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float r = length(c);
    if (r > 0.5) discard;
    gl_FragColor = vec4(vCol.rgb, vCol.a * smoothstep(0.5, 0.28, r));
  }
`;

const peakFragment = /* glsl */ `
  precision highp float;
  uniform float uSolid;
  varying vec4 vCol;
  varying float vHalo;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float r = length(c) * 2.0;
    if (r > 1.0) discard;
    if (uSolid > 0.5) {
      // A small lit sphere: bright on the key-light side, shadowed below.
      vec2 q = c * 2.0 / 0.78;
      float rr = dot(q, q);
      float halo = vHalo * pow(max(0.0, 1.0 - r), 2.0) * 0.7;
      if (rr > 1.0) {
        if (halo < 0.01) discard;
        gl_FragColor = vec4(vCol.rgb, halo * vCol.a);
        return;
      }
      vec3 nrm = vec3(q.x, -q.y, sqrt(1.0 - rr));
      float dif = max(dot(nrm, normalize(vec3(-0.55, 0.6, 0.6))), 0.0);
      float spec = pow(max(dot(reflect(-normalize(vec3(-0.55, 0.6, 0.6)), nrm), vec3(0.0, 0.0, 1.0)), 0.0), 24.0);
      vec3 col = vCol.rgb * (0.18 + 0.95 * dif) + spec * 0.6;
      float edge = smoothstep(1.0, 0.82, rr);
      gl_FragColor = vec4(col, max(edge, halo) * vCol.a);
      return;
    }
    // A small bright core; in use, a soft gold halo around it.
    float core = smoothstep(0.42, 0.18, r);
    float halo = vHalo * pow(1.0 - r, 2.2) * 0.6;
    float a = max(core, halo) * vCol.a;
    gl_FragColor = vec4(vCol.rgb * (0.7 + 0.6 * core), a);
  }
`;

export interface FibreField {
  group: THREE.Group;
  /** Memory positions (xyz, drawn radius), written by the caller each frame. */
  positions: Float32Array;
  /** Per memory: in use 0..1, opacity 0..1, grown 0..1, selected 0..1. */
  states: Float32Array;
  /** Per connection: in use, opacity, grown, selected. */
  edgeStates: Float32Array;
  /**
   * traces (Mass only): one per thought or reply, the memory it drew on. When
   * given, the Mass is drawn only from these: a point per thought with one
   * straight line to its memory, and one straight string per connection.
   */
  setGraph(nodes: readonly FieldNode[], edges: readonly FieldEdge[], traces?: readonly FieldTrace[]): void;
  /** Call after writing positions: re-centres the light and uploads if anything moved. */
  commitPositions(count: number): void;
  commitStates(): void;
  setView(pixelRatio: number, viewHeight: number, fovDeg: number): void;
  /** Centre and size of the form, for framing the camera. */
  bounds(): { center: THREE.Vector3; radius: number };
  dispose(): void;
}

interface StyleSpec {
  fibres: number;
  specks: number;
  maxFibres: number;
  maxSpecks: number;
  /** Average fibres / specks per memory: [young mind, extra when fully grown]. */
  fibresPerMemory: [number, number];
  specksPerMemory: [number, number];
  neighbourShare: number;
  alpha: number;
  blending: THREE.Blending;
  edgeAlpha: number;
  edgeTint: string;
  edgeTintMix: number;
  tip: string;
  tipMix: number;
}

function spec(style: FieldStyle, light: boolean): StyleSpec {
  if (style === "mass") {
    return {
      fibres: light ? 8000 : 12000,
      specks: light ? 18000 : 28000,
      maxFibres: 420,
      maxSpecks: 900,
      fibresPerMemory: [6, 10],
      specksPerMemory: [6, 12],
      neighbourShare: 0.35,
      alpha: 0.26,
      blending: THREE.NormalBlending,
      edgeAlpha: 0.85,
      edgeTint: "#ffffff",
      edgeTintMix: 0.5,
      tip: "#ffffff",
      tipMix: 0.6,
    };
  }
  return {
    fibres: light ? 8000 : 12000,
    specks: light ? 2500 : 4000,
    maxFibres: 440,
    maxSpecks: 150,
    fibresPerMemory: [6, 10],
    specksPerMemory: [2, 1.5],
    neighbourShare: 0.4,
    alpha: 0.3,
    blending: THREE.NormalBlending,
    edgeAlpha: 0.95,
    edgeTint: "#ffffff",
    edgeTintMix: 0.25,
    tip: "#ffffff",
    tipMix: 0.35,
  };
}

const LIGHT_DIR = new THREE.Vector3(-0.62, 0.55, 0.56).normalize();

export function createFibreField(style: FieldStyle, light: boolean, activeColor: string): FibreField {
  const s = spec(style, light);
  const group = new THREE.Group();
  group.name = "fibre-field";

  const positions = new Float32Array(FIELD_MAX_NODES * 4);
  const posTex = new THREE.DataTexture(positions, TEX, TEX, THREE.RGBAFormat, THREE.FloatType);
  const states = new Float32Array(FIELD_MAX_NODES * 4);
  const stateTex = new THREE.DataTexture(states, TEX, TEX, THREE.RGBAFormat, THREE.FloatType);
  const colors = new Uint8Array(FIELD_MAX_NODES * 4);
  const colorTex = new THREE.DataTexture(colors, TEX, TEX, THREE.RGBAFormat, THREE.UnsignedByteType);
  const edgeStates = new Float32Array(FIELD_MAX_EDGES * 4);
  const edgeTex = new THREE.DataTexture(edgeStates, ETEX_W, ETEX_H, THREE.RGBAFormat, THREE.FloatType);
  for (const t of [posTex, stateTex, colorTex, edgeTex]) {
    t.magFilter = THREE.NearestFilter;
    t.minFilter = THREE.NearestFilter;
    t.generateMipmaps = false;
    t.needsUpdate = true;
  }

  const shared = {
    uPos: { value: posTex },
    uState: { value: stateTex },
    uColor: { value: colorTex },
    uCenter: { value: new THREE.Vector3() },
    uBody: { value: 60 },
    uLight: { value: LIGHT_DIR.clone() },
    uReach: { value: 1 },
    uActive: { value: new THREE.Color(activeColor) },
  };
  const view = { uPR: { value: 1 }, uScale: { value: 400 } };

  const noRaycast = () => {};
  const make = <T extends THREE.Object3D>(o: T, order: number) => {
    o.frustumCulled = false;
    o.renderOrder = order;
    o.raycast = noRaycast;
    group.add(o);
    return o;
  };

  // Fibres.
  const fVerts = s.fibres * SEG * 2;
  const fGeo = new THREE.BufferGeometry();
  const fRef = new THREE.BufferAttribute(new Float32Array(fVerts * 4), 4);
  const fSeed = new THREE.BufferAttribute(new Float32Array(fVerts * 4), 4);
  fGeo.setAttribute("aRef", fRef);
  fGeo.setAttribute("aSeed", fSeed);
  // three wants a position attribute to know the vertex count.
  fGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(fVerts * 3), 3));
  fGeo.setDrawRange(0, 0);
  const fUniforms = { ...shared, uAlpha: { value: s.alpha }, uGain: { value: 1 } };
  const fMat = new THREE.ShaderMaterial({
    uniforms: fUniforms,
    vertexShader: fibreVertex,
    fragmentShader: lineFragment,
    transparent: true,
    depthWrite: false,
    blending: s.blending,
  });
  make(new THREE.LineSegments(fGeo, fMat), 1);

  // Specks.
  const sGeo = new THREE.BufferGeometry();
  const sRef = new THREE.BufferAttribute(new Float32Array(s.specks * 4), 4);
  const sSeed = new THREE.BufferAttribute(new Float32Array(s.specks * 4), 4);
  sGeo.setAttribute("aRef", sRef);
  sGeo.setAttribute("aSeed", sSeed);
  sGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(s.specks * 3), 3));
  sGeo.setDrawRange(0, 0);
  const sMat = new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      ...view,
      uLitCol: { value: new THREE.Color(style === "mass" ? "#5fb4ea" : "#ffffff") },
      uDarkCol: { value: new THREE.Color(style === "mass" ? "#071420" : "#1a1a22") },
    },
    vertexShader: speckVertex,
    fragmentShader: dotFragment,
    transparent: true,
    depthWrite: false,
  });
  make(new THREE.Points(sGeo, sMat), 2);

  // Connection strings.
  const eVerts = FIELD_MAX_EDGES * EDGE_SEG * 2;
  const eGeo = new THREE.BufferGeometry();
  const eRef = new THREE.BufferAttribute(new Float32Array(eVerts * 4), 4);
  const eSeed = new THREE.BufferAttribute(new Float32Array(eVerts * 3), 3);
  eGeo.setAttribute("aRef", eRef);
  eGeo.setAttribute("aSeed", eSeed);
  eGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(eVerts * 3), 3));
  eGeo.setDrawRange(0, 0);
  const eUniforms = {
    ...shared,
    uEdge: { value: edgeTex },
    uAlpha: { value: s.edgeAlpha },
    uTint: { value: new THREE.Color(s.edgeTint) },
    uTintMix: { value: s.edgeTintMix },
    uSag: { value: 1 },
  };
  const eMat = new THREE.ShaderMaterial({
    uniforms: eUniforms,
    vertexShader: edgeVertex,
    fragmentShader: lineFragment,
    transparent: true,
    depthWrite: false,
  });
  make(new THREE.LineSegments(eGeo, eMat), 3);

  // Peaks: a small bright point where each memory's fibres meet.
  const pGeo = new THREE.BufferGeometry();
  const pIndex = new THREE.BufferAttribute(new Float32Array(FIELD_MAX_NODES), 1);
  const pSize = new THREE.BufferAttribute(new Float32Array(FIELD_MAX_NODES), 1);
  pGeo.setAttribute("aIndex", pIndex);
  pGeo.setAttribute("aSize", pSize);
  pGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(FIELD_MAX_NODES * 3), 3));
  pGeo.setDrawRange(0, 0);
  const pMat = new THREE.ShaderMaterial({
    uniforms: { ...shared, ...view, uTip: { value: new THREE.Color(s.tip) }, uTipMix: { value: s.tipMix }, uSolid: { value: 0 } },
    vertexShader: peakVertex,
    fragmentShader: peakFragment,
    transparent: true,
    depthWrite: false,
  });
  make(new THREE.Points(pGeo, pMat), 4);

  const center = new THREE.Vector3();
  let radius = 60;
  let count = 0;

  const upload = (attr: THREE.BufferAttribute, used: number) => {
    attr.clearUpdateRanges();
    attr.addUpdateRange(0, Math.max(1, used * attr.itemSize));
    attr.needsUpdate = true;
  };

  function setGraph(nodes: readonly FieldNode[], edges: readonly FieldEdge[], traces?: readonly FieldTrace[]) {
    const n = Math.min(nodes.length, FIELD_MAX_NODES);
    count = n;
    if (style === "mass" && traces) {
      setTraceGraph(nodes, edges, traces, n);
      return;
    }
    eUniforms.uSag.value = 1;
    pMat.uniforms.uSolid.value = 0;
    const neighbours: { i: number; w: number }[][] = Array.from({ length: n }, () => []);
    for (const e of edges) {
      if (e.a >= n || e.b >= n || e.a === e.b) continue;
      neighbours[e.a].push({ i: e.b, w: Math.max(0.2, e.weight) });
      neighbours[e.b].push({ i: e.a, w: Math.max(0.2, e.weight) });
    }
    // Share the budgets out by how much each memory matters.
    const weight = nodes.slice(0, n).map((m) => (0.6 + m.importance * 0.35) * (1 + 0.35 * Math.min(m.degree, 12)));
    const total = weight.reduce((a, b) => a + b, 0) || 1;
    // Density is earned: a young mind (a few memories) is a sparse sketch of
    // short tufts, and only grows into the full form over thousands of
    // memories. growth runs 0 -> 1 from 1 to ~2,000 memories.
    const growth = THREE.MathUtils.clamp(Math.log10(Math.max(1, n)) / Math.log10(2000), 0, 1);
    // Slow build-up: the full ball only arrives near a couple of thousand.
    const g16 = Math.pow(growth, 3);
    const fibreTotal = Math.min(s.fibres, n * (s.fibresPerMemory[0] + s.fibresPerMemory[1] * g16));
    const speckTotal = Math.min(s.specks, n * (s.specksPerMemory[0] + s.specksPerMemory[1] * g16));
    const fibreCount = weight.map((w) => Math.max(n > 0 ? 1 : 0, Math.min(s.maxFibres, Math.round((fibreTotal * w) / total))));
    const speckCount = weight.map((w) => Math.min(s.maxSpecks, Math.round((speckTotal * w) / total)));

    // Fibre opacity falls as fibres pile up, so the body reads as a soft,
    // dense form rather than a white blob.
    const used = fibreCount.reduce((a, b) => a + b, 0);
    fUniforms.uAlpha.value = THREE.MathUtils.clamp(s.alpha * Math.pow(900 / Math.max(900, used), 0.45), 0.06, s.alpha);

    // In a big mind each fan stays near its own peak (a dense skin of fans,
    // like the reference) instead of crossing the whole form.
    // A young mind's tufts stay short, close to their own memory, instead of
    // fanning all the way into the middle.
    const reach = THREE.MathUtils.clamp(1.12 - Math.log10(Math.max(1, n)) * 0.26, 0.36, 1) * (0.3 + 0.7 * Math.pow(growth, 1.5));
    shared.uReach.value = reach;
    // Real connections are drawn as strings already; in a big mind fewer
    // fibres cross over to neighbours, so the form stays soft.
    const neighbourShare = s.neighbourShare * reach;
    // Strings fade as they multiply, so one string per connection still
    // reads as a fine web rather than white scribble.
    const edgeCount = Math.min(edges.length, FIELD_MAX_EDGES);
    eUniforms.uAlpha.value = s.edgeAlpha * 0.8 * THREE.MathUtils.clamp(Math.pow(30 / Math.max(30, edgeCount), 0.6), 0.05, 1);

    const ref = fRef.array as Float32Array;
    const seed = fSeed.array as Float32Array;
    let v = 0;
    const maxV = s.fibres * SEG * 2;
    for (let i = 0; i < n && v < maxV; i++) {
      colors.set([Math.round(nodes[i].color.r * 255), Math.round(nodes[i].color.g * 255), Math.round(nodes[i].color.b * 255), 255], i * 4);
      const rand = seeded(`${nodes[i].id}:fibres`);
      const near = neighbours[i];
      const nearTotal = near.reduce((a, b) => a + b.w, 0);
      for (let k = 0; k < fibreCount[i] && v < maxV; k++) {
        // Some fibres run to the memories it is really connected to; the
        // rest pull inward into the body of the form.
        const r0 = rand();
        let b = -1;
        if (near.length && r0 < neighbourShare) {
          let pick = rand() * nearTotal;
          for (const nb of near) {
            pick -= nb.w;
            if (pick <= 0) {
              b = nb.i;
              break;
            }
          }
          if (b < 0) b = near[near.length - 1].i;
        } else rand();
        const depth = (0.3 + Math.pow(rand(), 0.7) * 0.75) * reach;
        // A point in a ball, denser toward the middle.
        const u = rand() * 2 - 1;
        const a = rand() * Math.PI * 2;
        const rr = Math.cbrt(rand());
        const q = Math.sqrt(1 - u * u);
        const sx = Math.cos(a) * q * rr;
        const sy = u * rr;
        const sz = Math.sin(a) * q * rr;
        const tint = rand() * 2 - 1;
        for (let j = 0; j < SEG; j++) {
          for (const tt of [j / SEG, (j + 1) / SEG]) {
            ref[v * 4] = i;
            ref[v * 4 + 1] = b;
            ref[v * 4 + 2] = tt;
            ref[v * 4 + 3] = depth;
            seed[v * 4] = sx;
            seed[v * 4 + 1] = sy;
            seed[v * 4 + 2] = sz;
            seed[v * 4 + 3] = tint;
            v++;
          }
        }
      }
    }
    fGeo.setDrawRange(0, v);
    upload(fRef, v);
    upload(fSeed, v);
    colorTex.needsUpdate = true;

    // Specks gather in patches on and just inside each memory's peak.
    const sr = sRef.array as Float32Array;
    const ss = sSeed.array as Float32Array;
    let p = 0;
    for (let i = 0; i < n && p < s.specks; i++) {
      const rand = seeded(`${nodes[i].id}:specks`);
      // Each memory's patch sits along its own direction into the body.
      const patches = 1 + Math.floor(rand() * 3);
      const centres = Array.from({ length: patches }, () => [rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1, 0.06 + rand() * 0.4]);
      for (let k = 0; k < speckCount[i] && p < s.specks; k++) {
        const c = centres[k % patches];
        const g = () => (rand() + rand() + rand() - 1.5) * 0.9;
        sr[p * 4] = i;
        sr[p * 4 + 1] = -1;
        sr[p * 4 + 2] = THREE.MathUtils.clamp(c[3] + g() * 0.12, 0.01, 0.9);
        sr[p * 4 + 3] = 1.1 + rand() * 1.6;
        ss[p * 4] = c[0] * 0.6 + g() * 0.5;
        ss[p * 4 + 1] = c[1] * 0.6 + g() * 0.5;
        ss[p * 4 + 2] = c[2] * 0.6 + g() * 0.5;
        ss[p * 4 + 3] = rand() * 2 - 1;
        p++;
      }
    }
    sGeo.setDrawRange(0, p);
    upload(sRef, p);
    upload(sSeed, p);

    // One string per real connection.
    const er = eRef.array as Float32Array;
    const es = eSeed.array as Float32Array;
    let ev = 0;
    edges.slice(0, FIELD_MAX_EDGES).forEach((e, ei) => {
      if (e.a >= n || e.b >= n) return;
      const rand = seeded(`edge:${e.a}:${e.b}:${ei}`);
      const sx = rand() * 2 - 1;
      const sy = rand() * 2 - 1;
      const sz = rand() * 2 - 1;
      for (let j = 0; j < EDGE_SEG; j++) {
        for (const tt of [j / EDGE_SEG, (j + 1) / EDGE_SEG]) {
          er[ev * 4] = e.a;
          er[ev * 4 + 1] = e.b;
          er[ev * 4 + 2] = tt;
          er[ev * 4 + 3] = ei;
          es[ev * 3] = sx;
          es[ev * 3 + 1] = sy;
          es[ev * 3 + 2] = sz;
          ev++;
        }
      }
    });
    eGeo.setDrawRange(0, ev);
    upload(eRef, ev);
    upload(eSeed, ev);

    const pi = pIndex.array as Float32Array;
    const ps = pSize.array as Float32Array;
    for (let i = 0; i < n; i++) {
      pi[i] = i;
      ps[i] = (style === "mass" ? 1.2 : 1.6) + nodes[i].importance * 0.45 + Math.min(nodes[i].degree, 8) * 0.15;
    }
    pGeo.setDrawRange(0, n);
    upload(pIndex, n);
    upload(pSize, n);
  }

  function writeEdges(edges: readonly FieldEdge[], n: number) {
    const er = eRef.array as Float32Array;
    const es = eSeed.array as Float32Array;
    let ev = 0;
    edges.slice(0, FIELD_MAX_EDGES).forEach((e, ei) => {
      if (e.a >= n || e.b >= n) return;
      // Straight strings: two points each.
      for (const tt of [0, 1]) {
        er[ev * 4] = e.a;
        er[ev * 4 + 1] = e.b;
        er[ev * 4 + 2] = tt;
        er[ev * 4 + 3] = ei;
        es[ev * 3] = 0;
        es[ev * 3 + 1] = 0;
        es[ev * 3 + 2] = 0;
        ev++;
      }
    });
    eGeo.setDrawRange(0, ev);
    upload(eRef, ev);
    upload(eSeed, ev);
  }

  /**
   * The Mass, true to what he actually thought: every memory is a node, every
   * stored connection one straight string, and every thought or reply a blue
   * point with exactly one straight line to the memory it drew on. Nothing
   * decorative, so the fullness is earned by real thinking.
   */
  function setTraceGraph(nodes: readonly FieldNode[], edges: readonly FieldEdge[], traces: readonly FieldTrace[], n: number) {
    for (let i = 0; i < n; i++) {
      colors.set([Math.round(nodes[i].color.r * 255), Math.round(nodes[i].color.g * 255), Math.round(nodes[i].color.b * 255), 255], i * 4);
    }
    colorTex.needsUpdate = true;
    const list = traces.filter((t) => t.a >= 0 && t.a < n).slice(0, Math.min(s.fibres, s.specks));
    const ref = fRef.array as Float32Array;
    const seed = fSeed.array as Float32Array;
    const sr = sRef.array as Float32Array;
    const ss = sSeed.array as Float32Array;
    let v = 0;
    list.forEach((t, k) => {
      const rand = seeded(`trace:${t.key}`);
      // Into the body, mostly part-way, with a few reaching deep.
      const d = Math.pow(rand(), 0.8);
      const u = rand() * 2 - 1;
      const a = rand() * Math.PI * 2;
      const rr = Math.cbrt(rand());
      const q = Math.sqrt(1 - u * u);
      const sx = Math.cos(a) * q * rr;
      const sy = u * rr;
      const sz = Math.sin(a) * q * rr;
      const tint = rand() * 2 - 1;
      for (const tt of [0, 1]) {
        ref[v * 4] = t.a;
        ref[v * 4 + 1] = -2;
        ref[v * 4 + 2] = tt;
        ref[v * 4 + 3] = d;
        seed[v * 4] = sx;
        seed[v * 4 + 1] = sy;
        seed[v * 4 + 2] = sz;
        seed[v * 4 + 3] = tint;
        v++;
      }
      sr[k * 4] = t.a;
      sr[k * 4 + 1] = -2;
      sr[k * 4 + 2] = d;
      sr[k * 4 + 3] = 2.2 + rand() * 1.8;
      ss[k * 4] = sx;
      ss[k * 4 + 1] = sy;
      ss[k * 4 + 2] = sz;
      ss[k * 4 + 3] = rand() * 2 - 1;
    });
    fGeo.setDrawRange(0, v);
    upload(fRef, v);
    upload(fSeed, v);
    sGeo.setDrawRange(0, list.length);
    upload(sRef, list.length);
    upload(sSeed, list.length);
    // Lines thin out as they multiply, so thousands still read as fine fans.
    fUniforms.uAlpha.value = THREE.MathUtils.clamp(0.6 * Math.pow(120 / Math.max(120, list.length), 0.45), 0.13, 0.6);
    shared.uReach.value = 1;
    eUniforms.uSag.value = 0;
    pMat.uniforms.uSolid.value = 1;
    eUniforms.uAlpha.value = THREE.MathUtils.clamp(0.9 * Math.pow(40 / Math.max(40, edges.length), 0.4), 0.25, 0.9);
    writeEdges(edges, n);
    const pi = pIndex.array as Float32Array;
    const ps = pSize.array as Float32Array;
    const uses = new Array<number>(n).fill(0);
    for (const t of list) uses[t.a]++;
    for (let i = 0; i < n; i++) {
      pi[i] = i;
      // A memory is a crisp node, bigger the more it is drawn on and linked.
      ps[i] = 5 + nodes[i].importance * 0.8 + Math.min(nodes[i].degree, 8) * 0.35 + Math.min(Math.log2(1 + uses[i]) * 0.5, 3);
    }
    pGeo.setDrawRange(0, n);
    upload(pIndex, n);
    upload(pSize, n);
  }

  let lastSum = NaN;
  function commitPositions(n: number) {
    const m = Math.min(n, FIELD_MAX_NODES);
    center.set(0, 0, 0);
    let sum = 0;
    for (let i = 0; i < m; i++) {
      center.x += positions[i * 4];
      center.y += positions[i * 4 + 1];
      center.z += positions[i * 4 + 2];
      sum += positions[i * 4] * 1.3 + positions[i * 4 + 1] * 1.7 + positions[i * 4 + 2] * 2.1 + i * 1e-3;
    }
    if (m) center.divideScalar(m);
    let r = 0;
    for (let i = 0; i < m; i++) {
      r += Math.hypot(positions[i * 4] - center.x, positions[i * 4 + 1] - center.y, positions[i * 4 + 2] - center.z);
    }
    // A single memory still gets a body to fan into.
    radius = Math.max(m ? r / m : 0, 34);
    shared.uCenter.value.copy(center);
    shared.uBody.value = radius;
    if (sum !== lastSum) {
      lastSum = sum;
      posTex.needsUpdate = true;
    }
  }

  return {
    group,
    positions,
    states,
    edgeStates,
    setGraph,
    commitPositions,
    commitStates() {
      stateTex.needsUpdate = true;
      edgeTex.needsUpdate = true;
    },
    setView(pixelRatio, viewHeight, fovDeg) {
      view.uPR.value = pixelRatio;
      // Point sizes in world units: pixels = size * scale / distance.
      view.uScale.value = viewHeight / (2 * Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2)) / 2.4;
    },
    bounds() {
      return { center: center.clone(), radius: count ? radius : 0 };
    },
    dispose() {
      for (const g of [fGeo, sGeo, eGeo, pGeo]) g.dispose();
      for (const m of [fMat, sMat, eMat, pMat]) m.dispose();
      for (const t of [posTex, stateTex, colorTex, edgeTex]) t.dispose();
      group.removeFromParent();
    },
  };
}
