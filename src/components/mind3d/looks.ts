/**
 * Every way the mind map can be drawn. Each look keeps the same rules: one
 * sphere (or star, or cell...) per stored memory, one string per stored
 * connection, and the memories and strings in use light up while Maverick
 * uses them. What changes is the shape the mind takes, what memories and
 * strings look like, and the space around them.
 */

export type LookId =
  // The original two.
  | "tower"
  | "globe"
  // Option 1
  | "neural"
  | "constellation"
  // Option 2
  | "galaxy"
  | "cosmic"
  // Option 3
  | "helix"
  | "orbits"
  // Option 4
  | "crystal"
  | "hologram"
  // Option 5
  | "coral"
  | "synapse"
  // Option 6
  | "ink"
  | "blueprint";

/** How memories arrange themselves in space. */
export type LookLayout =
  | "tower" // layers by importance in a glass box
  | "cluster" // linked memories pull together freely
  | "shell" // memories spread over the surface of a sphere
  | "brain" // two hemispheres
  | "disc" // a flat spiral, oldest at the centre
  | "helix" // a double helix, oldest at the bottom
  | "orbits" // rings by importance around the core
  | "tree" // growing upward from the most connected memory
  | "lattice"; // snapped to a crystal grid

/** What one memory looks like. */
export type LookNode =
  | "tower" // shaded ball in a geodesic wireframe
  | "glossy" // lit glossy sphere
  | "soma" // glowing cell body with a bright nucleus
  | "star" // a point of light with a soft corona
  | "crystal" // faceted glass gem
  | "wire" // wireframe sphere, drawn in light
  | "ink"; // matte ink sphere on paper

/** How a string runs between two memories. */
export type LookCurve =
  | "sag" // hangs a little, like thread
  | "straight" // taut
  | "arc" // bows outward, away from the centre
  | "dendrite"; // wanders a little, like a nerve fibre

/** The space around the map. */
export type LookAmbient =
  | "tower"
  | "studio"
  | "stars"
  | "nebula"
  | "void"
  | "rings"
  | "grid"
  | "holo"
  | "deep"
  | "paper"
  | "blueprint";

export interface Look {
  id: LookId;
  name: string;
  /** One line, for the picker. */
  blurb: string;
  layout: LookLayout;
  node: LookNode;
  curve: LookCurve;
  ambient: LookAmbient;
  /** Memory colours by importance 1 (faint) … 5 (core). */
  palette: readonly [string, string, string, string, string];
  /** Thread colour strings drift toward, and how far (0..1). */
  thread: string;
  threadMix: number;
  /** String width in CSS pixels. */
  lineWidth: number;
  /** Resting string visibility, 0..1. */
  lineOpacity: number;
  /** Colour memories and strings take while in use. */
  activeColor: string;
  /** Solid background colour (also the fog colour). */
  background: string;
  /** Gradient stops for the backdrop, centre to edge. */
  backdrop?: readonly [string, string, string];
  bloom: { strength: number; radius: number; threshold: number } | null;
  exposure: number;
  /** Additive strings glow on dark backgrounds; normal ones read on light. */
  additive: boolean;
  /** Label look. */
  labels: "plain" | "tag" | "glow" | "ink" | "mono";
  /** A light (paper) look: dark text and controls over the map. */
  lightTheme?: boolean;
  /** Camera elevation in radians for flat layouts (disc, orbits). */
  elevation?: number;
}

const IMPORTANCE_WARM = ["#c4b6a4", "#e0ab9f", "#e6dccd", "#ec6d61", "#d9433d"] as const;

export const LOOKS: Record<LookId, Look> = {
  tower: {
    id: "tower",
    name: "Tower",
    blurb: "Memories in layers by importance, in a glass box over a street map",
    layout: "tower",
    node: "tower",
    curve: "sag",
    ambient: "tower",
    palette: ["#d8cf7a", "#ece3c6", "#f1d2b0", "#e58a6a", "#dd4a3c"],
    thread: "#e2cf6a",
    threadMix: 0.5,
    lineWidth: 1.1,
    lineOpacity: 0.55,
    activeColor: "#ffc46b",
    background: "#020306",
    bloom: { strength: 0.3, radius: 0.35, threshold: 0.85 },
    exposure: 1,
    additive: false,
    labels: "plain",
  },
  globe: {
    id: "globe",
    name: "Network",
    blurb: "Glossy coral and ivory spheres that cluster by connection",
    layout: "cluster",
    node: "glossy",
    curve: "straight",
    ambient: "studio",
    palette: IMPORTANCE_WARM,
    thread: "#e8b8a8",
    threadMix: 0.35,
    lineWidth: 1.3,
    lineOpacity: 0.6,
    activeColor: "#ffb14a",
    background: "#19191c",
    bloom: null,
    exposure: 0.9,
    additive: false,
    labels: "tag",
  },

  // ── Option 1 · Mission control ──────────────────────────────────────────
  neural: {
    id: "neural",
    name: "Neural",
    blurb: "A brain of two hemispheres: glowing neurons joined by nerve fibres",
    layout: "brain",
    node: "soma",
    curve: "dendrite",
    ambient: "nebula",
    palette: ["#6a5cff", "#8f7bff", "#c38bff", "#ff7ad9", "#ff5a8a"],
    thread: "#9d8cff",
    threadMix: 0.45,
    lineWidth: 1.4,
    lineOpacity: 0.55,
    activeColor: "#7ff6ff",
    background: "#05040c",
    backdrop: ["#1a1035", "#0b0820", "#030208"],
    bloom: { strength: 0.85, radius: 0.55, threshold: 0.2 },
    exposure: 1,
    additive: true,
    labels: "glow",
  },
  constellation: {
    id: "constellation",
    name: "Constellation",
    blurb: "Memories as stars on a celestial sphere, joined like constellations",
    layout: "shell",
    node: "star",
    curve: "arc",
    ambient: "stars",
    palette: ["#9fb4ff", "#c7d4ff", "#fff3d6", "#ffd37a", "#ff9e5e"],
    thread: "#aebfff",
    threadMix: 0.6,
    lineWidth: 1,
    lineOpacity: 0.5,
    activeColor: "#ffe08a",
    background: "#03050d",
    backdrop: ["#0d1530", "#060a1a", "#020309"],
    bloom: { strength: 1.05, radius: 0.6, threshold: 0.15 },
    exposure: 1,
    additive: true,
    labels: "plain",
  },

  // ── Option 2 · Immersive ────────────────────────────────────────────────
  galaxy: {
    id: "galaxy",
    name: "Galaxy",
    blurb: "A spiral galaxy: oldest memories at the core, newest on the arms",
    layout: "disc",
    node: "star",
    curve: "arc",
    ambient: "nebula",
    palette: ["#7aa7ff", "#a9c6ff", "#fff0e0", "#ffc27a", "#ff8a5c"],
    thread: "#c9b8ff",
    threadMix: 0.55,
    lineWidth: 1.1,
    lineOpacity: 0.5,
    activeColor: "#fff1a8",
    background: "#04030a",
    backdrop: ["#24123a", "#0c0718", "#020106"],
    bloom: { strength: 1.1, radius: 0.65, threshold: 0.15 },
    exposure: 1,
    additive: true,
    labels: "plain",
    elevation: 0.55,
  },
  cosmic: {
    id: "cosmic",
    name: "Cosmic web",
    blurb: "Glowing knots of memory strung on luminous filaments in the dark",
    layout: "cluster",
    node: "soma",
    curve: "dendrite",
    ambient: "void",
    palette: ["#3e7bff", "#4fb3ff", "#7ff0ff", "#ffd27a", "#ff9a3c"],
    thread: "#5cc8ff",
    threadMix: 0.55,
    lineWidth: 1.6,
    lineOpacity: 0.6,
    activeColor: "#ffffff",
    background: "#000000",
    backdrop: ["#06101c", "#02050a", "#000000"],
    bloom: { strength: 1.2, radius: 0.7, threshold: 0.1 },
    exposure: 1,
    additive: true,
    labels: "glow",
  },

  // ── Option 3 · App tabs ─────────────────────────────────────────────────
  helix: {
    id: "helix",
    name: "Helix",
    blurb: "A double helix of memories, oldest at the bottom, newest at the top",
    layout: "helix",
    node: "glossy",
    curve: "straight",
    ambient: "deep",
    palette: ["#5eead4", "#67e8f9", "#a5b4fc", "#f0abfc", "#fb7185"],
    thread: "#9be7ff",
    threadMix: 0.4,
    lineWidth: 1.4,
    lineOpacity: 0.6,
    activeColor: "#ffe17a",
    background: "#071019",
    backdrop: ["#123044", "#0a1a28", "#04090f"],
    bloom: { strength: 0.35, radius: 0.4, threshold: 0.75 },
    exposure: 1,
    additive: false,
    labels: "tag",
  },
  orbits: {
    id: "orbits",
    name: "Orbits",
    blurb: "A solar system: core memories at the centre, faint ones on the outer rings",
    layout: "orbits",
    node: "glossy",
    curve: "arc",
    ambient: "rings",
    palette: ["#94a3b8", "#7dd3fc", "#fde68a", "#fb923c", "#f43f5e"],
    thread: "#fcd9a8",
    threadMix: 0.45,
    lineWidth: 1.2,
    lineOpacity: 0.55,
    activeColor: "#fff3b0",
    background: "#06070d",
    backdrop: ["#1a1d2e", "#0b0d17", "#030408"],
    bloom: { strength: 0.45, radius: 0.5, threshold: 0.7 },
    exposure: 1,
    additive: false,
    labels: "tag",
    elevation: 0.62,
  },

  // ── Option 4 · Bottom sheet ─────────────────────────────────────────────
  crystal: {
    id: "crystal",
    name: "Crystal",
    blurb: "Faceted glass gems set in a crystal lattice, linked by fine silver wire",
    layout: "lattice",
    node: "crystal",
    curve: "straight",
    ambient: "studio",
    palette: ["#a5f3fc", "#c4b5fd", "#e9d5ff", "#fbcfe8", "#fda4af"],
    thread: "#e5e7eb",
    threadMix: 0.6,
    lineWidth: 1.1,
    lineOpacity: 0.6,
    activeColor: "#ffd166",
    background: "#0f1016",
    backdrop: ["#2a2b38", "#16171f", "#08080c"],
    bloom: { strength: 0.4, radius: 0.4, threshold: 0.8 },
    exposure: 1,
    additive: false,
    labels: "tag",
  },
  hologram: {
    id: "hologram",
    name: "Hologram",
    blurb: "A projected sphere of light: wireframe memories over a scanning grid",
    layout: "shell",
    node: "wire",
    curve: "arc",
    ambient: "holo",
    palette: ["#22d3ee", "#38bdf8", "#67e8f9", "#a7f3d0", "#f0fdfa"],
    thread: "#22d3ee",
    threadMix: 0.7,
    lineWidth: 1.2,
    lineOpacity: 0.55,
    activeColor: "#fde047",
    background: "#010a0d",
    backdrop: ["#043040", "#021820", "#00070a"],
    bloom: { strength: 0.9, radius: 0.5, threshold: 0.2 },
    exposure: 1,
    additive: true,
    labels: "mono",
  },

  // ── Option 5 · Journal ──────────────────────────────────────────────────
  coral: {
    id: "coral",
    name: "Coral",
    blurb: "A living coral that grows upward, glowing like the deep sea",
    layout: "tree",
    node: "soma",
    curve: "sag",
    ambient: "deep",
    palette: ["#2dd4bf", "#5eead4", "#f9a8d4", "#fb7185", "#f97316"],
    thread: "#fda4af",
    threadMix: 0.4,
    lineWidth: 1.8,
    lineOpacity: 0.6,
    activeColor: "#fef08a",
    background: "#020b12",
    backdrop: ["#06324a", "#041a28", "#01070c"],
    bloom: { strength: 0.8, radius: 0.6, threshold: 0.25 },
    exposure: 1,
    additive: true,
    labels: "glow",
  },
  synapse: {
    id: "synapse",
    name: "Synapse",
    blurb: "A tangle of fine nerve fibres where memories fire like synapses",
    layout: "cluster",
    node: "soma",
    curve: "dendrite",
    ambient: "nebula",
    palette: ["#f59e0b", "#fbbf24", "#fde68a", "#fca5a5", "#f472b6"],
    thread: "#fcd34d",
    threadMix: 0.5,
    lineWidth: 1.1,
    lineOpacity: 0.55,
    activeColor: "#ffffff",
    background: "#0a0503",
    backdrop: ["#2a1408", "#140904", "#050201"],
    bloom: { strength: 0.9, radius: 0.55, threshold: 0.2 },
    exposure: 1,
    additive: true,
    labels: "plain",
  },

  // ── Option 6 · Studio light ─────────────────────────────────────────────
  ink: {
    id: "ink",
    name: "Ink",
    blurb: "Ink spheres and pen strokes on warm paper",
    layout: "cluster",
    node: "ink",
    curve: "sag",
    ambient: "paper",
    palette: ["#a8a29e", "#78716c", "#44403c", "#b91c1c", "#7f1d1d"],
    thread: "#3f3a36",
    threadMix: 0.7,
    lineWidth: 1.2,
    lineOpacity: 0.7,
    activeColor: "#dc2626",
    background: "#f3eee4",
    backdrop: ["#fbf8f1", "#f1ebdf", "#e2d9c8"],
    bloom: null,
    exposure: 1,
    additive: false,
    labels: "ink",
    lightTheme: true,
  },
  blueprint: {
    id: "blueprint",
    name: "Blueprint",
    blurb: "A drafting-table blueprint: white wireframes on a blue grid",
    layout: "orbits",
    node: "wire",
    curve: "straight",
    ambient: "blueprint",
    palette: ["#bfdbfe", "#dbeafe", "#eff6ff", "#fef9c3", "#fde68a"],
    thread: "#e0f2fe",
    threadMix: 0.8,
    lineWidth: 1.1,
    lineOpacity: 0.7,
    activeColor: "#fde047",
    background: "#0b3a75",
    backdrop: ["#1556a3", "#0d438a", "#082e61"],
    bloom: null,
    exposure: 1,
    additive: false,
    labels: "mono",
    elevation: 0.5,
  },
};

export const isLookId = (v: unknown): v is LookId => typeof v === "string" && v in LOOKS;

/** Memory colour for a look and importance. */
export function lookColor(look: Look, importance: number) {
  const i = Math.min(5, Math.max(1, Math.round(importance))) - 1;
  return look.palette[i];
}
