"use client";

import { createPortal } from "react-dom";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Maximize2, Minimize2, Plus, Scan, Search, Sparkles } from "lucide-react";
import { api } from "@/lib/client/api";
import { useMind } from "./mind-provider";
import { NodeInspector } from "./node-inspector";
import { LinkInspector, Playback, useGrowthSteps, visibleAt } from "./map-extras";
import { NETWORK_COLORS, TOWER_COLORS } from "./mind3d/memory";
import { LOOKS, type LookId } from "./mind3d/looks";
import { LOOK_SHORT, layoutById, lookStore, type LayoutId } from "./layouts/config";

const MindCanvas = dynamic(() => import("./mind-canvas"), {
  ssr: false,
  loading: () => <div className="absolute inset-0 grid place-items-center text-sm text-ink-400">Loading map…</div>,
});

function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize({ width: Math.round(width), height: Math.round(height) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size] as const;
}

/** Switches between a layout's two mind maps. */
export function LookSwitch({ layout, className = "" }: { layout: LayoutId; className?: string }) {
  const store = lookStore(layout);
  const looks = layoutById(layout).looks;
  const view = useSyncExternalStore(store.subscribe, store.get, () => looks[0]);
  return (
    <div role="radiogroup" aria-label="Map style" className={`flex shrink-0 rounded-lg bg-white/[0.06] p-0.5 ${className}`}>
      {looks.map((value) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={view === value}
          aria-label={`${LOOKS[value].name} map`}
          title={LOOKS[value].blurb}
          onClick={() => store.set(value)}
          className={`h-7 rounded-md px-2 text-[11px] font-medium transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-glow-violet/60 ${
            view === value ? "bg-white/15 text-white" : "text-ink-300 hover:text-white"
          }`}
        >
          {LOOK_SHORT[value]}
        </button>
      ))}
    </div>
  );
}

export function MapPanel({
  layout = "mission",
  chrome = "full",
  expanded = false,
  onToggleExpanded,
  playback = true,
  controlsClassName = "right-2 top-2",
  controls = true,
  empty = true,
  round = false,
  playbackTarget = null,
}: {
  layout?: LayoutId;
  /** full: a header with search and tools. minimal: just the map, with a small switch floating on it. */
  chrome?: "full" | "minimal";
  expanded?: boolean;
  onToggleExpanded?: () => void;
  playback?: boolean;
  /** Where the floating switch sits in minimal chrome. */
  controlsClassName?: string;
  /** Minimal chrome: show the floating map switch (off for a tiny porthole). */
  controls?: boolean;
  /** Show the "mindmap is empty" note when there are no memories. */
  empty?: boolean;
  /** The map sits in a round window. */
  round?: boolean;
  /** Draw the growth playback bar in this element instead of on the map. */
  playbackTarget?: HTMLElement | null;
}) {
  const { graph, loading, error, selectedId, select, refresh, focus } = useMind();
  const [ref, size] = useSize<HTMLDivElement>();
  const [query, setQuery] = useState("");
  const [fitNonce, setFitNonce] = useState(0);
  const [adding, setAdding] = useState(false);
  const [newLabel, setNewLabel] = useState("");
  const [addError, setAddError] = useState<string | null>(null);
  const [edgeId, setEdgeId] = useState<string | null>(null);
  const [step, setStep] = useState<number | null>(null);
  const steps = useGrowthSteps(graph);
  const visible = useMemo(() => visibleAt(steps, step), [steps, step]);
  const compact = size.height > 0 && size.height < 430;
  const store = lookStore(layout);
  const view: LookId = useSyncExternalStore(store.subscribe, store.get, () => layoutById(layout).looks[0]);
  const minimal = chrome === "minimal";

  async function addNode(e: React.FormEvent) {
    e.preventDefault();
    const label = newLabel.trim();
    if (!label) return;
    try {
      const node = await api.createNode({ label });
      await refresh();
      setNewLabel("");
      setAdding(false);
      setAddError(null);
      setTimeout(() => focus(node.id), 300);
    } catch (err) {
      setAddError((err as Error).message);
    }
  }

  return (
    <section className="relative flex h-full min-h-0 flex-col" aria-label="Mindmap">
      {!minimal && (
      <header className="flex items-center gap-2 border-b border-white/5 px-3 py-2.5">
        <div className="flex items-center gap-2 pl-1 pr-2">
          <Sparkles className="size-4 text-glow-violet" aria-hidden />
          <h2 className="text-sm font-semibold tracking-tight text-white">Mindmap</h2>
          <span className="hidden rounded-full bg-white/5 px-2 py-0.5 text-[11px] tabular-nums text-ink-300 sm:inline">
            {graph.nodes.length} nodes · {graph.edges.length} links
          </span>
        </div>
        <label className="relative ml-auto flex min-w-0 max-w-56 flex-1 items-center">
          <Search className="pointer-events-none absolute left-2.5 size-3.5 text-ink-400" aria-hidden />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                const q = query.trim().toLowerCase();
                const hit = graph.nodes.find((n) => n.label.toLowerCase().includes(q));
                if (hit) focus(hit.id);
              }
              if (e.key === "Escape") setQuery("");
            }}
            placeholder="Find a node…"
            aria-label="Find a node"
            className="h-8 w-full rounded-lg border border-white/5 bg-white/[0.03] pl-8 pr-2 text-xs text-ink-100 placeholder:text-ink-400 focus:border-glow-violet/50 focus:outline-none"
          />
        </label>
        <LookSwitch layout={layout} />
        <IconButton label="Add a node" onClick={() => setAdding((v) => !v)}>
          <Plus className="size-4" />
        </IconButton>
        <IconButton label="Fit to screen" onClick={() => setFitNonce(Date.now())}>
          <Scan className="size-4" />
        </IconButton>
        {onToggleExpanded && (
          <IconButton label={expanded ? "Shrink map" : "Expand map"} onClick={onToggleExpanded} className="hidden md:grid">
            {expanded ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
          </IconButton>
        )}
      </header>
      )}

      {adding && !minimal && (
        <form onSubmit={addNode} className="flex items-center gap-2 border-b border-white/5 px-3 py-2 animate-fade-in">
          <input
            autoFocus
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && setAdding(false)}
            placeholder="New node label"
            aria-label="New node label"
            className="h-8 flex-1 rounded-lg border border-white/10 bg-ink-900 px-2.5 text-sm focus:border-glow-violet/60 focus:outline-none"
          />
          <button type="submit" className="h-8 rounded-lg bg-glow-violet px-3 text-xs font-medium text-ink-950 hover:brightness-110">
            Add
          </button>
          {addError && <p className="text-xs text-rose-400">{addError}</p>}
        </form>
      )}

      <div ref={ref} className="relative min-h-0 flex-1 overflow-hidden">
        {size.width > 0 && (
          <MindCanvas
            key={view}
            view={view}
            width={size.width}
            height={size.height}
            query={query}
            fitNonce={fitNonce}
            visible={visible}
            selectedEdgeId={edgeId}
            onSelectEdge={setEdgeId}
            round={round}
          />
        )}

        {!loading && graph.nodes.length === 0 && !error && empty && (
          <div className="pointer-events-none absolute inset-x-0 bottom-14 grid place-items-center p-6 text-center">
            <div className="max-w-xs animate-fade-in rounded-xl bg-ink-950/55 px-4 py-3 backdrop-blur-sm">
              <p className="text-sm font-medium text-white">The mindmap is empty</p>
              <p className="mt-1.5 text-sm text-ink-300">
                Tell the bot about yourself, your projects or what you care about. It will grow its memory here, live.
              </p>
            </div>
          </div>
        )}
        {error && (
          <div className="absolute inset-x-4 top-4 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
            Couldn&apos;t load the mindmap: {error}
          </div>
        )}

        {minimal && controls && (
          <div className={`absolute z-10 flex items-center gap-1 ${controlsClassName}`}>
            <LookSwitch layout={layout} className="bg-ink-950/60 backdrop-blur" />
            <IconButton label="Fit to screen" onClick={() => setFitNonce(Date.now())} className="bg-ink-950/60 backdrop-blur">
              <Scan className="size-4" />
            </IconButton>
            {onToggleExpanded && (
              <IconButton
                label={expanded ? "Back to the chat" : "Full screen map"}
                onClick={onToggleExpanded}
                className="bg-ink-950/60 backdrop-blur"
                active={expanded}
              >
                {expanded ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
              </IconButton>
            )}
          </div>
        )}

        {graph.nodes.length > 0 && !selectedId && !compact && !minimal && (
          <div className="pointer-events-none absolute left-3 top-3 rounded-lg bg-ink-950/60 px-2.5 py-1.5 text-[11px] text-ink-300 backdrop-blur">
            <div className="flex justify-between gap-6">
              <span>Faint</span>
              <span>Core memory</span>
            </div>
            <div
              className="mt-1 h-1 w-40 rounded-full"
              style={{
                background: `linear-gradient(90deg, ${(view === "tower" ? TOWER_COLORS : view === "globe" ? NETWORK_COLORS : LOOKS[view].palette).join(", ")})`,
              }}
            />
          </div>
        )}

        {graph.nodes.length > 0 && !selectedId && !edgeId && !compact && playback && !playbackTarget && (
          <div className="pointer-events-none absolute inset-x-2 bottom-[max(0.5rem,env(safe-area-inset-bottom))] mx-auto max-w-xl">
            <Playback steps={steps} step={step} onStep={setStep} />
          </div>
        )}

        {edgeId && !selectedId && <LinkInspector key={edgeId} edgeId={edgeId} onClose={() => setEdgeId(null)} />}
        {selectedId && <NodeInspector key={selectedId} nodeId={selectedId} onClose={() => select(null)} />}
      </div>
      {/* Above the chat the map is short: the playback bar gets its own slim
          row under the map instead of covering it. */}
      {graph.nodes.length > 0 && playbackTarget &&
        createPortal(<Playback steps={steps} step={step} onStep={setStep} compact />, playbackTarget)}
      {graph.nodes.length > 0 && compact && playback && !playbackTarget && (
        <div className="border-t border-white/5 px-1.5">
          <Playback steps={steps} step={step} onStep={setStep} compact />
        </div>
      )}
    </section>
  );
}

export function IconButton({
  label,
  onClick,
  children,
  className = "",
  active = false,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
  className?: string;
  active?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className={`grid size-8 shrink-0 place-items-center rounded-lg text-ink-300 transition hover:bg-white/5 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-glow-violet/60 ${
        active ? "bg-white/5 text-white" : ""
      } ${className}`}
    >
      {children}
    </button>
  );
}
