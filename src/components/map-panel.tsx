"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";
import { Maximize2, Minimize2, Plus, Scan, Search, Sparkles } from "lucide-react";
import { api } from "@/lib/client/api";
import { KIND_STYLE } from "@/lib/client/kinds";
import { NODE_KINDS } from "@/lib/mind/types";
import { useMind } from "./mind-provider";
import { NodeInspector } from "./node-inspector";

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

export function MapPanel({
  expanded,
  onToggleExpanded,
}: {
  expanded: boolean;
  onToggleExpanded: () => void;
}) {
  const { graph, loading, error, selectedId, select, refresh, focus } = useMind();
  const [ref, size] = useSize<HTMLDivElement>();
  const [query, setQuery] = useState("");
  const [fitNonce, setFitNonce] = useState(0);
  const [adding, setAdding] = useState(false);
  const [newLabel, setNewLabel] = useState("");
  const [addError, setAddError] = useState<string | null>(null);

  const kindsInUse = useMemo(
    () => NODE_KINDS.filter((k) => graph.nodes.some((n) => n.kind === k)),
    [graph.nodes],
  );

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
      <header className="flex items-center gap-2 border-b border-white/5 px-3 py-2.5">
        <div className="flex items-center gap-2 pl-1 pr-2">
          <Sparkles className="size-4 text-glow-violet" aria-hidden />
          <h2 className="text-sm font-semibold tracking-tight text-white">Mindmap</h2>
          <span className="rounded-full bg-white/5 px-2 py-0.5 text-[11px] tabular-nums text-ink-300">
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
        <IconButton label="Add a node" onClick={() => setAdding((v) => !v)}>
          <Plus className="size-4" />
        </IconButton>
        <IconButton label="Fit to screen" onClick={() => setFitNonce(Date.now())}>
          <Scan className="size-4" />
        </IconButton>
        <IconButton label={expanded ? "Shrink map" : "Expand map"} onClick={onToggleExpanded} className="hidden md:grid">
          {expanded ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
        </IconButton>
      </header>

      {adding && (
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
        {size.width > 0 && graph.nodes.length > 0 && (
          <MindCanvas width={size.width} height={size.height} query={query} fitNonce={fitNonce} />
        )}

        {!loading && graph.nodes.length === 0 && !error && (
          <div className="absolute inset-0 grid place-items-center p-8 text-center">
            <div className="max-w-xs animate-fade-in">
              <div className="mx-auto mb-4 size-14 rounded-full orb opacity-80" />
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

        {kindsInUse.length > 0 && !selectedId && (
          <ul className="pointer-events-none absolute bottom-3 left-3 flex max-w-[70%] flex-wrap gap-x-3 gap-y-1 rounded-lg bg-ink-950/60 px-2.5 py-1.5 text-[11px] text-ink-300 backdrop-blur">
            {kindsInUse.map((k) => (
              <li key={k} className="flex items-center gap-1.5">
                <span className="size-2 rounded-full" style={{ background: KIND_STYLE[k].color }} />
                {KIND_STYLE[k].label}
              </li>
            ))}
          </ul>
        )}

        {selectedId && <NodeInspector key={selectedId} nodeId={selectedId} onClose={() => select(null)} />}
      </div>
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
