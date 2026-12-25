/**
 * Every way the mind map can be drawn. Each look keeps the same rules: one
 * shape per stored memory, one string per stored connection, and the
 * memories and strings in use light up while Maverick uses them. What
 * changes is the whole structure: the shape the mind takes, what a memory
 * is (a cell, a building, a portal, a glass card...), how strings run, the
 * world around it and how you move through it.
 */

export type LookId =
  | "tower"
  | "globe"
  | "brain"
  | "wiresphere"
  | "anadol"
  | "core"
  | "street"
  | "orbits"
  | "heat"
  | "geodesic"
  | "survey"
  | "mass"
  | "chaos"
  | "radial"
  | "thought";

/** How memories arrange themselves in space. */
export type LookLayout =
  | "tower" // layers by importance in a glass box
  | "cluster" // linked memories pull together freely
  | "brain" // two hemispheres, memories on the cortex
  | "dome" // on the inside of a sky dome, seen from its centre
  | "city" // on the ground, a street grid
  | "tunnel" // along the walls of a tube, oldest first
  | "helix" // a double helix, oldest at the bottom
  | "orbits" // rings by importance around the core
  | "lattice" // snapped to a crystal grid
  | "panes" // on stacked glass sheets by importance
  | "tree" // growing upward from the most connected memory
  | "islands" // groups of linked memories become islands
  | "radial" // rings outward from the most connected memory, flat
  | "sphere" // on the outside of a globe
  | "core" // packed tight around a centre
  | "spikes" // thrown out from the centre along spikes
  | "street" // over a street map, higher the newer
  | "topics" // topics as regions of one form, memories as peaks on its surface
  | "shell"
  | "disc";

/** What one memory looks like. */
export type LookNode =
  | "tower" // shaded ball in a geodesic wireframe
  | "glossy" // lit glossy sphere
  | "soma" // glowing cell body with a bright nucleus
  | "star" // a point of light with a soft corona
  | "crystal" // faceted glass gem
  | "wire" // wireframe sphere, drawn in light
  | "ink" // matte ink sphere on paper
  | "block" // a lit building, taller the more it matters
  | "portal" // a glowing ring you fly through
  | "card" // a glass card standing on its sheet
  | "pin" // a marker on a hill
  | "planet" // a shaded planet, ringed when it matters most
  | "fan" // a flat fan disc lying on the sphere, with a tuft
  | "heat" // a soft, solid blob coloured by heat
  | "tip" // a bright point at a spike's tip
  | "speckle" | "tuft" // a patch of blue speckles
  | "cross" // a survey cross
  | "riser" // a point held up on a thin line from the ground
  | "field"; // a peak in the shared fibre field (see fibre-field.ts)

/** How a string runs between two memories. */
export type LookCurve =
  | "sag" // hangs a little, like thread
  | "straight" // taut
  | "arc" // bows outward, away from the centre
  | "dendrite" // wanders a little, like a nerve fibre
  | "skyway" // a high bridge between rooftops
  | "great" // follows the curve of the globe
  | "branch" // rises and curves like a branch
  | "flow" // swings wide around the whole form
  | "sweep"; // sweeps out toward the rim and back

/** The world around the map. */
export type LookAmbient =
  | "tower"
  | "studio"
  | "cortex"
  | "skydome"
  | "night"
  | "tube"
  | "deep"
  | "rings"
  | "panes"
  | "forest"
  | "sea"
  | "paper"
  | "blueprint"
  | "stars"
  | "nebula"
  | "void"
  | "holo"
  | "grid"
  | "wireball"
  | "hull"
  | "ring"
  | "streets"
  | "chart"
  | "page"
  | "smoke"
  | "field";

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
  /** Camera elevation in radians for flat layouts (city, orbits...). */
  elevation?: number;
  /** Memory size relative to the usual (small for thread-heavy looks). */
  nodeScale?: number;
  /** Key light direction for threads (see LinkLook.light). */
  light?: [number, number, number];
  /** How you move: orbit around it (default), stand inside it, or fly through it. */
  camera?: "orbit" | "inside" | "fly";
  /** Lens width in degrees (wider for being inside or flying). */
  fov?: number;
  /** Drawn as one fibre field (node "field"): the thread mass or the coloured thought map. */
  field?: "mass" | "thought";
}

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
    palette: ["#c4b6a4", "#e0ab9f", "#e6dccd", "#ec6d61", "#d9433d"],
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
  brain: {
    id: "brain",
    name: "Brain",
    blurb: "A see-through brain: neurons sit in the folds of two hemispheres, wired by nerve fibres",
    layout: "brain",
    node: "soma",
    curve: "dendrite",
    ambient: "cortex",
    palette: ["#6a5cff", "#8f7bff", "#c38bff", "#ff7ad9", "#ff5a8a"],
    thread: "#b9a8ff",
    threadMix: 0.45,
    lineWidth: 1.2,
    lineOpacity: 0.5,
    activeColor: "#7ff6ff",
    background: "#05040c",
    backdrop: ["#140c2a", "#0a0718", "#030208"],
    bloom: { strength: 0.4, radius: 0.35, threshold: 0.5 },
    exposure: 1,
    additive: true,
    labels: "glow",
  },
  wiresphere: {
    id: "wiresphere",
    name: "Wire sphere",
    blurb: "A wire globe with green and yellow fans growing on its skin; connections cut straight through the middle",
    layout: "sphere",
    node: "fan",
    curve: "straight",
    ambient: "wireball",
    palette: ["#4d7c0f", "#65a30d", "#84cc16", "#bef264", "#facc15"],
    thread: "#9ca3af",
    threadMix: 0.85,
    lineWidth: 0.9,
    lineOpacity: 0.45,
    activeColor: "#fde047",
    background: "#000000",
    bloom: { strength: 0.25, radius: 0.3, threshold: 0.7 },
    exposure: 1,
    additive: true,
    labels: "plain",
  },

  // ── Option 2 · Immersive ────────────────────────────────────────────────
  anadol: {
    id: "anadol",
    name: "Thread sculpture",
    blurb: "Memories thrown out on spikes from the centre, strung with many-coloured threads, like Refik Anadol's work",
    layout: "spikes",
    node: "tip",
    curve: "straight",
    ambient: "void",
    palette: ["#f43f5e", "#f59e0b", "#22c55e", "#06b6d4", "#a855f7"],
    thread: "#ffffff",
    threadMix: 0.05,
    lineWidth: 1.4,
    lineOpacity: 0.75,
    activeColor: "#ffffff",
    background: "#050505",
    bloom: { strength: 0.3, radius: 0.35, threshold: 0.6 },
    exposure: 1,
    additive: true,
    labels: "plain",
    nodeScale: 0.8,
  },
  core: {
    id: "core",
    name: "Core and ring",
    blurb: "A bright many-coloured core inside a great ring; teal connections sweep out toward the rim",
    layout: "core",
    node: "tip",
    curve: "sweep",
    ambient: "ring",
    palette: ["#3b82f6", "#a855f7", "#ec4899", "#f97316", "#facc15"],
    thread: "#2dd4bf",
    threadMix: 0.45,
    lineWidth: 1.1,
    lineOpacity: 0.42,
    activeColor: "#fef08a",
    background: "#020507",
    bloom: { strength: 0.35, radius: 0.4, threshold: 0.62 },
    exposure: 1,
    additive: true,
    labels: "plain",
    nodeScale: 0.75,
  },

  // ── Option 3 · App tabs ─────────────────────────────────────────────────
  street: {
    id: "street",
    name: "Street rise",
    blurb: "Memories rise on thin lines from a street map, higher the newer they are, with the time up the side",
    layout: "street",
    node: "riser",
    curve: "sag",
    ambient: "streets",
    palette: ["#fde68a", "#fcd34d", "#fb923c", "#f87171", "#ef4444"],
    thread: "#fbbf24",
    threadMix: 0.4,
    lineWidth: 1.1,
    lineOpacity: 0.6,
    activeColor: "#ffe2a8",
    background: "#030304",
    bloom: { strength: 0.3, radius: 0.3, threshold: 0.7 },
    exposure: 1,
    additive: true,
    labels: "tag",
    elevation: 0.42,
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
    bloom: { strength: 0.35, radius: 0.4, threshold: 0.75 },
    exposure: 1,
    additive: false,
    labels: "tag",
    elevation: 0.62,
  },

  // ── Option 4 · Bottom sheet ─────────────────────────────────────────────
  heat: {
    id: "heat",
    name: "Heat form",
    blurb: "Memories melt into one solid, heat-coloured form (hottest = most important); blue connections stream round it",
    layout: "core",
    node: "heat",
    curve: "flow",
    ambient: "smoke",
    palette: ["#4338ca", "#a21caf", "#e11d48", "#f97316", "#fde047"],
    thread: "#3b82f6",
    threadMix: 0.92,
    lineWidth: 1.4,
    lineOpacity: 0.75,
    activeColor: "#ffffff",
    background: "#000000",
    bloom: { strength: 0.25, radius: 0.4, threshold: 0.75 },
    exposure: 1,
    additive: true,
    labels: "plain",
    nodeScale: 1.15,
  },
  geodesic: {
    id: "geodesic",
    name: "Geodesic",
    blurb: "Many-coloured memories on a geodesic globe, joined by fine grey lines",
    layout: "sphere",
    node: "glossy",
    curve: "straight",
    ambient: "hull",
    palette: ["#22d3ee", "#a3e635", "#facc15", "#f472b6", "#a78bfa"],
    thread: "#9ca3af",
    threadMix: 0.9,
    lineWidth: 1,
    lineOpacity: 0.55,
    activeColor: "#ffffff",
    background: "#000000",
    bloom: null,
    exposure: 1,
    additive: false,
    labels: "tag",
  },

  // ── Option 5 · Journal ──────────────────────────────────────────────────
  survey: {
    id: "survey",
    name: "Survey chart",
    blurb: "An old survey chart: memories are crosses on bone-white branches, inside a compass ring with a ruler",
    layout: "radial",
    node: "cross",
    curve: "branch",
    ambient: "chart",
    palette: ["#a8a29e", "#d6d3d1", "#e7e5e4", "#f5f5f4", "#ffffff"],
    thread: "#d8cbb4",
    threadMix: 0.85,
    lineWidth: 1.8,
    lineOpacity: 0.75,
    activeColor: "#fbbf24",
    background: "#0d0d0d",
    backdrop: ["#262626", "#151515", "#080808"],
    bloom: null,
    exposure: 1,
    additive: false,
    labels: "mono",
    elevation: 1.15,
  },
  mass: {
    id: "mass",
    name: "Thread mass",
    blurb: "A soft grey mass of fine threads pulled into sharp points, with memories as clouds of blue specks",
    layout: "topics",
    node: "field",
    curve: "sag",
    ambient: "field",
    palette: ["#eef3fa", "#eef3fa", "#eef3fa", "#eef3fa", "#eef3fa"],
    thread: "#f2f7ff",
    threadMix: 0,
    lineWidth: 1,
    lineOpacity: 1,
    activeColor: "#fbbf24",
    background: "#1b1d1f",
    backdrop: ["#3a3d40", "#232527", "#121314"],
    bloom: null,
    exposure: 1,
    additive: false,
    labels: "tag",
    field: "mass",
  },
  thought: {
    id: "thought",
    name: "Thought map",
    blurb: "Every topic its own colour: fans of threads rising to sharp peaks, one string per real connection, with names",
    layout: "topics",
    node: "field",
    curve: "sag",
    ambient: "field",
    palette: ["#e8a23a", "#e8a23a", "#e8a23a", "#e8a23a", "#e8a23a"],
    thread: "#ffffff",
    threadMix: 0,
    lineWidth: 1,
    lineOpacity: 1,
    activeColor: "#ffffff",
    background: "#040405",
    backdrop: ["#0d0d10", "#070708", "#020203"],
    bloom: null,
    exposure: 1,
    additive: false,
    labels: "tag",
    field: "thought",
  },

  // ── Option 6 · Studio light ─────────────────────────────────────────────
  chaos: {
    id: "chaos",
    name: "Order of chaos",
    blurb: "A dark ball of scratchy threads on a pale page, with small serif names around it",
    layout: "core",
    node: "ink",
    curve: "dendrite",
    ambient: "page",
    palette: ["#57534e", "#44403c", "#292524", "#1c1917", "#0c0a09"],
    thread: "#1c1917",
    threadMix: 0.9,
    lineWidth: 0.9,
    lineOpacity: 0.8,
    activeColor: "#b91c1c",
    background: "#e4e4e2",
    backdrop: ["#efefed", "#e4e4e2", "#d6d6d3"],
    bloom: null,
    exposure: 1,
    additive: false,
    labels: "ink",
    lightTheme: true,
    nodeScale: 0.28,
  },
  radial: {
    id: "radial",
    name: "Ink map",
    blurb: "A hand-drawn mind map on warm paper: rings spread out from his most connected memory",
    layout: "radial",
    node: "ink",
    curve: "sag",
    ambient: "paper",
    palette: ["#a8a29e", "#78716c", "#44403c", "#b91c1c", "#7f1d1d"],
    thread: "#3f3a36",
    threadMix: 0.7,
    lineWidth: 1.9,
    lineOpacity: 0.75,
    activeColor: "#dc2626",
    background: "#f3eee4",
    backdrop: ["#fbf8f1", "#f1ebdf", "#e2d9c8"],
    bloom: null,
    exposure: 1,
    additive: false,
    labels: "ink",
    lightTheme: true,
    elevation: 0.62,
    nodeScale: 1.7,
    light: [-0.5, 0.8, 0.3],
  },
};

export const isLookId = (v: unknown): v is LookId => typeof v === "string" && v in LOOKS;

/** Memory colour for a look and importance. */
export function lookColor(look: Look, importance: number) {
  const i = Math.min(5, Math.max(1, Math.round(importance))) - 1;
  return look.palette[i];
}
