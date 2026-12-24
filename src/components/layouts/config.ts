import { isLookId, type LookId } from "../mind3d/looks";

/**
 * The ways the whole app can be laid out. Each is a different arrangement of
 * the same three things (the chat, his mind map, his thoughts), with its own
 * pair of 3D mind maps to switch between.
 */
export type LayoutId = "classic" | "mission" | "immersive" | "tabs" | "sheet" | "journal" | "studio";

export interface LayoutOption {
  id: LayoutId;
  /** Number shown in the picker and used in ?layout=N. */
  number: number;
  name: string;
  blurb: string;
  looks: readonly [LookId, LookId];
}

export const LAYOUTS: readonly LayoutOption[] = [
  {
    id: "mission",
    number: 1,
    name: "Mission control",
    blurb: "A control room: the mind on a big screen, live readouts and his thoughts on a ticker.",
    looks: ["mass", "street"],
  },
  {
    id: "immersive",
    number: 2,
    name: "Immersive",
    blurb: "The mind fills the whole screen. The chat floats over it on glass.",
    looks: ["anadol", "core"],
  },
  {
    id: "tabs",
    number: 3,
    name: "App tabs",
    blurb: "Like a phone app: Chat, Mind and Thoughts each get the full screen, with tabs at the bottom.",
    looks: ["street", "orbits"],
  },
  {
    id: "sheet",
    number: 4,
    name: "Bottom sheet",
    blurb: "The mind fills the screen and the chat slides up from the bottom, like Maps.",
    looks: ["heat", "geodesic"],
  },
  {
    id: "journal",
    number: 5,
    name: "Journal",
    blurb: "His thoughts come first, big and readable. The mind sits in a round window you can open.",
    looks: ["survey", "mass"],
  },
  {
    id: "studio",
    number: 6,
    name: "Studio light",
    blurb: "A light, paper-like workspace, with the mind drawn as an ink ball or a hand-drawn map.",
    looks: ["chaos", "radial"],
  },
  {
    id: "classic",
    number: 0,
    name: "Classic",
    blurb: "The layout you have now: map above the chat, with the tower and the network.",
    looks: ["tower", "globe"],
  },
];

export const layoutById = (id: LayoutId) => LAYOUTS.find((l) => l.id === id) ?? LAYOUTS[LAYOUTS.length - 1];

// v2: Samuel picked the map-above-chat layout (12-24), so older saved
// choices from the six-option preview no longer apply.
const LAYOUT_KEY = "mindmahp:layout:v2";
const DEFAULT_LAYOUT: LayoutId = "mission";
const LOOK_KEY = (layout: LayoutId) => `mindmahp:look:${layout}`;
const LEGACY_VIEW_KEY = "mindmahp:map-view";

function read(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Applies for this visit only.
  }
}

function createStore<T>(load: () => T, save: (v: T) => void) {
  const listeners = new Set<() => void>();
  let current: { v: T } | null = null;
  return {
    get(): T {
      if (!current) current = { v: load() };
      return current.v;
    },
    set(next: T) {
      current = { v: next };
      save(next);
      listeners.forEach((l) => l());
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** The chosen layout: ?layout=N in the link wins (and is remembered), then this device's choice. */
export const layoutStore = createStore<LayoutId>(
  () => {
    if (typeof window === "undefined") return DEFAULT_LAYOUT;
    const param = new URLSearchParams(window.location.search).get("layout");
    if (param !== null) {
      const hit = LAYOUTS.find((l) => String(l.number) === param || l.id === param);
      if (hit) {
        write(LAYOUT_KEY, hit.id);
        return hit.id;
      }
    }
    const saved = read(LAYOUT_KEY);
    return LAYOUTS.some((l) => l.id === saved) ? (saved as LayoutId) : DEFAULT_LAYOUT;
  },
  (id) => {
    write(LAYOUT_KEY, id);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("layout", String(layoutById(id).number));
      window.history.replaceState(null, "", url);
    }
  },
);

const lookStores = new Map<LayoutId, ReturnType<typeof createStore<LookId>>>();

/** Which of a layout's two maps is showing, remembered per layout on this device. */
export function lookStore(layout: LayoutId) {
  let store = lookStores.get(layout);
  if (!store) {
    const [first, second] = layoutById(layout).looks;
    store = createStore<LookId>(
      () => {
        const saved = read(LOOK_KEY(layout)) ?? (layout === "classic" ? (read(LEGACY_VIEW_KEY) === "globe" ? "globe" : null) : null);
        return isLookId(saved) && (saved === first || saved === second) ? saved : first;
      },
      (v) => write(LOOK_KEY(layout), v),
    );
    lookStores.set(layout, store);
  }
  return store;
}

/** Short names for the map switch, so two fit side by side on a phone. */
export const LOOK_SHORT: Record<LookId, string> = {
  tower: "Tower",
  globe: "Network",
  brain: "Brain",
  wiresphere: "Sphere",
  anadol: "Threads",
  core: "Core",
  street: "Street",
  orbits: "Orbits",
  heat: "Heat",
  geodesic: "Geodesic",
  survey: "Survey",
  mass: "Mass",
  chaos: "Chaos",
  radial: "Ink",
};
