"use client";

import { LayoutGrid, PanelLeft, Settings2, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { feelingColor } from "@/lib/mood";
import { IconButton } from "../map-panel";
import { useMind } from "../mind-provider";
import { ThoughtsPanel, useTicker } from "../thoughts-panel";
import { useThoughts } from "../thoughts-provider";
import { LAYOUTS, type LayoutId } from "./config";

/** What every layout arranges: built once by the shell, placed by each layout. */
export interface Slots {
  chat: ReactNode;
  /** The list of chats. */
  sidebar: ReactNode;
  botName: string;
  keyboardOpen: boolean;
  openChats(): void;
  openSettings(): void;
  openPicker(): void;
}

/** Chats, layouts and settings, for a layout's own header. */
export function HeaderTools({ slots, className = "" }: { slots: Slots; className?: string }) {
  return (
    <div className={`flex items-center gap-0.5 ${className}`}>
      <IconButton label="Change layout" onClick={slots.openPicker}>
        <LayoutGrid className="size-4" />
      </IconButton>
      <IconButton label="Customize bot" onClick={slots.openSettings}>
        <Settings2 className="size-4" />
      </IconButton>
    </div>
  );
}

export function ChatsButton({ slots, className = "" }: { slots: Slots; className?: string }) {
  return (
    <IconButton label="Open chats" onClick={slots.openChats} className={className}>
      <PanelLeft className="size-4" />
    </IconButton>
  );
}

/** Memories, connections and his feeling, as numbers anyone can read at a glance. */
export function useReadouts() {
  const { graph } = useMind();
  const { mood, journal } = useThoughts();
  return {
    memories: graph.nodes.length,
    links: graph.edges.length,
    thoughts: journal.length,
    feeling: mood?.feeling ?? null,
    feelingColor: mood ? feelingColor(mood.feeling) : null,
  };
}

/** His current thought (or the reply he's working out), one line or a few. */
export function ThoughtLine({
  className = "",
  lines = 1,
  onOpen,
  label = true,
}: {
  className?: string;
  lines?: number;
  onOpen?: () => void;
  label?: boolean;
}) {
  const ticker = useTicker();
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label="Open his thoughts"
      className={`flex w-full min-w-0 items-start gap-2 text-left ${className}`}
    >
      {label && (
        <span
          className={`mt-[5px] size-1.5 shrink-0 rounded-full ${ticker.live ? "animate-pulse-soft bg-glow-cyan" : "bg-ink-400"}`}
          aria-hidden
        />
      )}
      <span
        className="min-w-0 flex-1 overflow-hidden"
        style={{ display: "-webkit-box", WebkitLineClamp: lines, WebkitBoxOrient: "vertical" }}
      >
        {label && <span className="mr-1.5 text-ink-400">{ticker.live ? "Thinking:" : "Last thought:"}</span>}
        {ticker.text}
      </span>
    </button>
  );
}

/** His whole thoughts section in a sheet over everything. */
export function ThoughtsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40" onClick={onClose}>
      <div className="absolute inset-0 bg-black/55 animate-fade-in" />
      <div
        className="panel absolute inset-x-0 bottom-0 flex h-[78%] flex-col rounded-t-2xl pb-[env(safe-area-inset-bottom)] animate-fade-in md:inset-x-auto md:right-4 md:top-4 md:bottom-4 md:h-auto md:w-[420px] md:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="His thoughts"
      >
        <div className="flex justify-end px-2 pt-2">
          <IconButton label="Close thoughts" onClick={onClose}>
            <X className="size-4" />
          </IconButton>
        </div>
        <div className="min-h-0 flex-1">
          <ThoughtsPanel expanded onToggle={onClose} />
        </div>
      </div>
    </div>
  );
}

/** Choose one of the layouts. */
export function LayoutPicker({
  open,
  current,
  onPick,
  onClose,
}: {
  open: boolean;
  current: LayoutId;
  onPick: (id: LayoutId) => void;
  onClose: () => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    list.current?.querySelector<HTMLButtonElement>("[aria-checked=true]")?.focus();
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="theme-dark fixed inset-0 z-50" onClick={onClose}>
      <div className="absolute inset-0 bg-black/65 animate-fade-in" />
      <div
        className="absolute inset-x-0 bottom-0 flex max-h-[88%] flex-col rounded-t-2xl border border-white/10 bg-ink-900 pb-[env(safe-area-inset-bottom)] text-ink-100 shadow-2xl animate-fade-in md:inset-x-auto md:left-1/2 md:top-1/2 md:bottom-auto md:w-[560px] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Choose a layout"
      >
        <div className="flex items-center gap-2 px-4 pb-2 pt-4">
          <div>
            <h2 className="text-base font-semibold text-white">Choose a layout</h2>
            <p className="text-xs text-ink-300">Each one has two 3D mind maps. Switch between them on the map.</p>
          </div>
          <IconButton label="Close" onClick={onClose} className="ml-auto">
            <X className="size-4" />
          </IconButton>
        </div>
        <div ref={list} role="radiogroup" aria-label="Layouts" className="scroll-thin min-h-0 flex-1 space-y-2 overflow-y-auto px-3 pb-4">
          {LAYOUTS.map((l) => (
            <button
              key={l.id}
              type="button"
              role="radio"
              aria-checked={l.id === current}
              onClick={() => onPick(l.id)}
              className={`flex w-full items-start gap-3 rounded-xl border p-3 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-glow-violet/60 ${
                l.id === current ? "border-glow-violet/60 bg-glow-violet/10" : "border-white/8 bg-white/[0.03] hover:bg-white/[0.06]"
              }`}
            >
              <LayoutThumb id={l.id} />
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline gap-2">
                  <span className="text-sm font-semibold text-white">
                    {l.number > 0 ? `${l.number}. ` : ""}
                    {l.name}
                  </span>
                  {l.id === current && <span className="text-[10px] font-medium uppercase tracking-wider text-glow-violet">On</span>}
                </span>
                <span className="mt-0.5 block text-xs leading-snug text-ink-300">{l.blurb}</span>
                <span className="mt-1.5 flex flex-wrap gap-1">
                  {l.looks.map((look) => (
                    <span key={look} className="rounded-full bg-white/[0.06] px-2 py-0.5 text-[10px] text-ink-200">
                      {LOOK_NAMES[look]}
                    </span>
                  ))}
                </span>
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

const LOOK_NAMES: Record<string, string> = {
  tower: "Tower",
  globe: "Network",
  brain: "See-through brain",
  wiresphere: "Green wire sphere",
  anadol: "Thread sculpture",
  core: "Core and ring",
  street: "Rising over a street map",
  orbits: "Solar system",
  heat: "Heat form with flow lines",
  geodesic: "Geodesic globe",
  survey: "Survey chart",
  mass: "Grey thread mass",
  chaos: "Order of chaos (ink ball)",
  radial: "Hand-drawn ink map",
};

/** A tiny drawing of each layout, so they can be told apart at a glance. */
function LayoutThumb({ id }: { id: LayoutId }) {
  const box = "relative h-16 w-10 shrink-0 overflow-hidden rounded-md border border-white/15 bg-ink-950";
  const map = "absolute bg-gradient-to-br from-glow-violet/60 to-glow-cyan/40";
  const chat = "absolute bg-white/25";
  switch (id) {
    case "mission":
      return (
        <span className={box}>
          <span className={`${map} inset-x-0.5 top-0.5 h-6 rounded-sm`} />
          <span className="absolute inset-x-0.5 top-7 flex h-1.5 gap-0.5">
            <span className="flex-1 rounded-[1px] bg-glow-cyan/50" />
            <span className="flex-1 rounded-[1px] bg-glow-cyan/50" />
            <span className="flex-1 rounded-[1px] bg-glow-cyan/50" />
          </span>
          <span className={`${chat} inset-x-0.5 bottom-0.5 top-9.5 rounded-sm`} />
        </span>
      );
    case "immersive":
      return (
        <span className={box}>
          <span className={`${map} inset-0`} />
          <span className="absolute inset-x-0.5 bottom-0.5 h-7 rounded-sm bg-white/30 backdrop-blur" />
        </span>
      );
    case "tabs":
      return (
        <span className={box}>
          <span className={`${chat} inset-x-0.5 top-0.5 bottom-3 rounded-sm`} />
          <span className="absolute inset-x-0 bottom-0 flex h-2.5 items-center justify-around border-t border-white/20">
            <span className="size-1 rounded-full bg-white/70" />
            <span className="size-1 rounded-full bg-white/30" />
            <span className="size-1 rounded-full bg-white/30" />
          </span>
        </span>
      );
    case "sheet":
      return (
        <span className={box}>
          <span className={`${map} inset-0`} />
          <span className="absolute inset-x-0 bottom-0 h-6 rounded-t-md bg-white/35">
            <span className="mx-auto mt-0.5 block h-0.5 w-3 rounded-full bg-white/80" />
          </span>
        </span>
      );
    case "journal":
      return (
        <span className={box}>
          <span className={`${map} left-0.5 top-0.5 size-4 rounded-full`} />
          <span className="absolute right-0.5 top-1 h-0.5 w-3.5 bg-white/60" />
          <span className="absolute right-0.5 top-2.5 h-0.5 w-3.5 bg-white/40" />
          <span className="absolute right-0.5 top-4 h-0.5 w-3.5 bg-white/40" />
          <span className={`${chat} inset-x-0.5 bottom-0.5 top-6 rounded-sm`} />
        </span>
      );
    case "studio":
      return (
        <span className={`${box} !bg-[#f3eee4]`}>
          <span className="absolute inset-x-1 top-1 h-6 rounded-sm border border-stone-400 bg-[#fbf8f1]" />
          <span className="absolute inset-x-1 bottom-1 top-8 rounded-sm bg-stone-300" />
        </span>
      );
    default:
      return (
        <span className={box}>
          <span className={`${map} inset-x-0 top-0 h-7`} />
          <span className={`${chat} inset-x-0.5 bottom-0.5 top-8 rounded-sm`} />
        </span>
      );
  }
}

/** A bottom sheet that snaps between a peek, half the screen and nearly all of it. */
export function useSheet(keyboardOpen: boolean) {
  const [chosen, setSnap] = useState<0 | 1 | 2>(1);
  // Typing always gets the tall sheet, so the reply stays in view.
  const snap: 0 | 1 | 2 = keyboardOpen ? 2 : chosen;
  return [snap, setSnap] as const;
}
