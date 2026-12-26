"use client";

import { Brain, ChevronRight, PanelLeft, Settings2, X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { feelingColor } from "@/lib/mood";
import { IconButton } from "../map-panel";
import { useMind } from "../mind-provider";
import { ThoughtsPanel, ago, useNow, useTicker } from "../thoughts-panel";
import { useThoughts } from "../thoughts-provider";

/** What every layout arranges: built once by the shell, placed by each layout. */
export interface Slots {
  chat: ReactNode;
  /** The list of chats. */
  sidebar: ReactNode;
  botName: string;
  keyboardOpen: boolean;
  openChats(): void;
  openSettings(): void;
}

/** Settings, for a layout's own header. */
export function HeaderTools({ slots, className = "" }: { slots: Slots; className?: string }) {
  return (
    <div className={`flex items-center gap-0.5 ${className}`}>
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

/**
 * His newest thought, big enough to read while you chat: a few lines that
 * fill in word by word while he thinks (newest words kept in view), with
 * when he thought it and how he felt. Tap for the whole journal.
 */
export function ThoughtCard({ onOpen, lines = 3 }: { onOpen: () => void; lines?: number }) {
  const ticker = useTicker();
  const { journal } = useThoughts();
  const now = useNow(30_000);
  const body = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    // While he's thinking, follow the newest words.
    const el = body.current;
    if (el && ticker.live) el.scrollTop = el.scrollHeight;
  }, [ticker.text, ticker.live]);
  const color = ticker.feeling ? feelingColor(ticker.feeling) : null;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label="Open all his thoughts"
      className={`thought-card group block w-full rounded-xl px-3 pb-2.5 pt-2 text-left transition ${ticker.live ? "is-live" : ""}`}
    >
      <span className="flex items-center gap-1.5 text-[11px] leading-none">
        <span className={`relative grid size-4 place-items-center ${ticker.live ? "text-glow-cyan" : "text-glow-violet"}`}>
          <Brain className="size-3.5" />
          {ticker.live && <span className="absolute inset-0 animate-ping rounded-full bg-glow-cyan/30" aria-hidden />}
        </span>
        <span className="thought-title font-semibold uppercase tracking-[0.14em] text-ink-100">
          {ticker.live ? "Thinking" : "His last thought"}
        </span>
        {!ticker.live && ticker.at !== undefined && <span className="text-ink-300">· {ago(ticker.at, now)}</span>}
        {!ticker.live && ticker.feeling && color && (
          <span className="flex items-center gap-1 text-ink-200">
            · <span className="size-1.5 rounded-full" style={{ background: color }} aria-hidden />
            <span style={{ color }}>{ticker.feeling}</span>
          </span>
        )}
        <span className="ml-auto flex items-center gap-0.5 font-medium text-glow-violet">
          {journal.length > 1 ? `All ${journal.length}` : "Open"}
          <ChevronRight className="size-3.5 transition group-hover:translate-x-0.5" />
        </span>
      </span>
      <p
        ref={body}
        className="thought-text mt-1.5 overflow-hidden text-[14px] leading-[1.4] text-ink-50"
        style={
          ticker.live
            ? { maxHeight: `${lines * 1.4}em` }
            : { display: "-webkit-box", WebkitLineClamp: lines, WebkitBoxOrient: "vertical" }
        }
      >
        {ticker.text}
        {ticker.live && <span className="ml-0.5 inline-block h-[1em] w-[2px] translate-y-[2px] animate-pulse-soft bg-glow-cyan" aria-hidden />}
      </p>
    </button>
  );
}

/** His whole thoughts section in a sheet over everything. */
export function ThoughtsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40" onClick={onClose}>
      <div className="absolute inset-0 bg-black/25 animate-fade-in" />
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
