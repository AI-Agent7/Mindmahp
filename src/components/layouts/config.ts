import { isLookId, type LookId } from "../mind3d/looks";

/**
 * The app's layout: the mind map above the chat, so it can be watched growing
 * live, with Samuel's two chosen 3D maps to switch between (12-24).
 */
export type LayoutId = "mission";

export interface LayoutOption {
  id: LayoutId;
  name: string;
  looks: readonly [LookId, LookId];
}

export const LAYOUTS: readonly LayoutOption[] = [{ id: "mission", name: "Live mind", looks: ["mass", "street"] }];

export const layoutById = (id: LayoutId) => LAYOUTS.find((l) => l.id === id) ?? LAYOUTS[0];

const LOOK_KEY = (layout: LayoutId) => `mindmahp:look:${layout}`;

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

const lookStores = new Map<LayoutId, ReturnType<typeof createStore<LookId>>>();

/** Which of a layout's two maps is showing, remembered per layout on this device. */
export function lookStore(layout: LayoutId) {
  let store = lookStores.get(layout);
  if (!store) {
    const [first, second] = layoutById(layout).looks;
    store = createStore<LookId>(
      () => {
        const saved = read(LOOK_KEY(layout));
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
