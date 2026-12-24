"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowRight, Pause, Play, Radio, Rewind, SkipBack, SkipForward, Trash2, X } from "lucide-react";
import { api } from "@/lib/client/api";
import { KIND_STYLE } from "@/lib/client/kinds";
import type { MindGraph } from "@/lib/mind/types";
import { useMind } from "./mind-provider";

// ---------------------------------------------------------------------------
// Link card: what a line on the map means.

export function LinkInspector({ edgeId, onClose }: { edgeId: string; onClose: () => void }) {
  const { graph, refresh, focus } = useMind();
  const [busy, setBusy] = useState(false);
  const edge = graph.edges.find((e) => e.id === edgeId);
  const source = graph.nodes.find((n) => n.id === edge?.sourceId);
  const target = graph.nodes.find((n) => n.id === edge?.targetId);
  if (!edge || !source || !target) return null;

  const relation = edge.relation.replace(/_/g, " ");
  const created = new Date(edge.createdAt).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

  async function remove() {
    setBusy(true);
    try {
      await api.deleteEdge(edgeId);
      await refresh();
      onClose();
    } finally {
      setBusy(false);
    }
  }

  const memory = (n: typeof source) => (
    <button
      type="button"
      onClick={() => {
        onClose();
        focus(n.id);
      }}
      className="group w-full rounded-xl border border-white/5 bg-white/[0.03] p-3 text-left transition hover:border-white/15 hover:bg-white/[0.06] focus-visible:outline focus-visible:outline-2 focus-visible:outline-glow-violet/60"
    >
      <div className="flex items-center gap-2">
        <span className="size-2 shrink-0 rounded-full" style={{ background: KIND_STYLE[n.kind].color }} />
        <span className="truncate text-sm font-medium text-white">{n.label}</span>
        <span className="ml-auto text-[11px] text-ink-400 group-hover:text-ink-200">Open</span>
      </div>
      {n.summary && <p className="mt-1.5 line-clamp-3 text-xs leading-relaxed text-ink-300">{n.summary}</p>}
    </button>
  );

  return (
    <div
      role="dialog"
      aria-label={`Link: ${source.label} ${relation} ${target.label}`}
      className="absolute inset-x-3 bottom-3 z-10 mx-auto flex max-w-sm flex-col gap-2.5 rounded-2xl border border-white/10 bg-ink-900/[0.97] p-3 shadow-2xl shadow-black/50 backdrop-blur-xl animate-fade-in md:inset-x-auto md:right-3"
    >
      <div className="flex items-center gap-2">
        <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-ink-400">How these connect</p>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="ml-auto grid size-7 place-items-center rounded-lg text-ink-400 hover:bg-white/5 hover:text-white"
        >
          <X className="size-4" />
        </button>
      </div>
      {memory(source)}
      <div className="flex items-center justify-center gap-2 text-sm text-amber-100">
        <span className="h-px flex-1 bg-gradient-to-r from-transparent to-amber-200/40" />
        <span className="rounded-full border border-amber-200/25 bg-amber-200/10 px-2.5 py-0.5 font-medium">{relation}</span>
        <ArrowRight className="size-3.5 text-amber-200/70" aria-hidden />
        <span className="h-px flex-1 bg-gradient-to-l from-transparent to-amber-200/40" />
      </div>
      {memory(target)}
      <div className="flex items-center justify-between pt-0.5 text-[11px] text-ink-400">
        <span>
          Linked {created} · strength {edge.weight}
        </span>
        <button
          type="button"
          onClick={remove}
          disabled={busy}
          className="flex items-center gap-1 rounded-md px-1.5 py-1 text-ink-400 hover:bg-rose-500/10 hover:text-rose-300 disabled:opacity-50"
        >
          <Trash2 className="size-3.5" /> Remove link
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Playback: replay how the map grew, one memory or link at a time.

type Step = { kind: "node" | "edge"; id: string; at: string; label: string };

export function useGrowthSteps(graph: MindGraph) {
  return useMemo<Step[]>(() => {
    const byId = new Map(graph.nodes.map((n) => [n.id, n.label]));
    const steps: Step[] = [
      ...graph.nodes.map((n) => ({ kind: "node" as const, id: n.id, at: n.createdAt, label: n.label })),
      ...graph.edges.map((e) => ({
        kind: "edge" as const,
        id: e.id,
        at: e.createdAt,
        label: `${byId.get(e.sourceId) ?? "?"} ${e.relation.replace(/_/g, " ")} ${byId.get(e.targetId) ?? "?"}`,
      })),
    ];
    // Memories before the links that need them when they share a moment.
    return steps.sort((a, b) => a.at.localeCompare(b.at) || (a.kind === b.kind ? 0 : a.kind === "node" ? -1 : 1));
  }, [graph]);
}

/** Which memories and links are on screen at a playback step (null = live). */
export function visibleAt(steps: Step[], step: number | null) {
  if (step === null) return null;
  const nodes = new Set<string>();
  const edges = new Set<string>();
  for (const s of steps.slice(0, step)) (s.kind === "node" ? nodes : edges).add(s.id);
  return { nodes, edges };
}

export function Playback({
  steps,
  step,
  onStep,
  compact = false,
}: {
  compact?: boolean;
  steps: Step[];
  /** null = live: showing everything and following new memories. */
  step: number | null;
  onStep: (step: number | null) => void;
}) {
  const total = steps.length;
  const [playing, setPlaying] = useState<0 | 1 | -1>(0);
  const current = step ?? total;

  // About 12 seconds for a whole replay, never slower than one step a second.
  const interval = Math.min(1000, Math.max(220, 12000 / Math.max(1, total)));
  useEffect(() => {
    if (!playing) return;
    const t = setTimeout(() => {
      const next = current + playing;
      if (next >= total) {
        onStep(null);
        setPlaying(0);
      } else if (next <= 0) {
        onStep(0);
        setPlaying(0);
      } else onStep(next);
    }, interval);
    return () => clearTimeout(t);
  }, [playing, current, total, interval, onStep]);

  if (total === 0) return null;
  const last = steps[current - 1];
  const when = last
    ? new Date(last.at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
    : "Before the first memory";
  const live = step === null;

  const btn =
    `grid ${compact ? "size-8" : "size-9"} shrink-0 place-items-center rounded-lg text-ink-200 transition hover:bg-white/10 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-glow-violet/60 disabled:opacity-35`;

  return (
    <div
      className={
        compact
          ? "pointer-events-auto"
          : "pointer-events-auto rounded-2xl border border-white/10 bg-ink-950/75 px-2 pb-1.5 pt-1 shadow-xl shadow-black/40 backdrop-blur-md"
      }
    >
      <div className="flex items-center gap-0.5">
        <button
          type="button"
          className={btn}
          aria-label="Play backwards"
          title="Play backwards"
          disabled={current === 0}
          onClick={() => setPlaying(playing === -1 ? 0 : -1)}
        >
          {playing === -1 ? <Pause className="size-4" /> : <Rewind className="size-4" />}
        </button>
        <button
          type="button"
          className={btn}
          aria-label="Step back"
          title="Step back"
          disabled={current === 0}
          onClick={() => {
            setPlaying(0);
            onStep(Math.max(0, current - 1));
          }}
        >
          <SkipBack className="size-4" />
        </button>
        <button
          type="button"
          className={`${btn} bg-white/10 text-white`}
          aria-label={playing === 1 ? "Pause" : "Play how it grew"}
          title={playing === 1 ? "Pause" : "Play how it grew"}
          onClick={() => {
            if (playing === 1) return setPlaying(0);
            if (live) onStep(0);
            setPlaying(1);
          }}
        >
          {playing === 1 ? <Pause className="size-4" /> : <Play className="size-4" />}
        </button>
        <button
          type="button"
          className={btn}
          aria-label="Step forward"
          title="Step forward"
          disabled={live}
          onClick={() => {
            setPlaying(0);
            onStep(current + 1 >= total ? null : current + 1);
          }}
        >
          <SkipForward className="size-4" />
        </button>
        <input
          type="range"
          min={0}
          max={total}
          value={current}
          aria-label="Map growth"
          onChange={(e) => {
            setPlaying(0);
            const v = Number(e.target.value);
            onStep(v >= total ? null : v);
          }}
          className="mind-range mx-2 h-9 min-w-0 flex-1"
          style={{ ["--fill" as string]: `${(current / total) * 100}%` }}
        />
        <button
          type="button"
          onClick={() => {
            setPlaying(0);
            onStep(null);
          }}
          className={`flex h-7 shrink-0 items-center gap-1 rounded-full px-2 text-[11px] font-medium transition ${
            live ? "bg-rose-500/15 text-rose-200" : "text-ink-300 hover:bg-white/10"
          }`}
          aria-label="Back to live"
        >
          <Radio className={`size-3 ${live ? "animate-pulse" : ""}`} /> Live
        </button>
      </div>
      <p className={`truncate px-1.5 text-[11px] text-ink-400 ${compact && step === null ? "hidden" : ""}`}>
        {live ? (
          <>Live · grows as you chat · {total} steps so far</>
        ) : (
          <>
            {when} · {current} of {total}
            {last && <span className="text-ink-200"> · {last.kind === "node" ? "remembered" : "linked"} {last.label}</span>}
          </>
        )}
      </p>
    </div>
  );
}
