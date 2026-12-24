"use client";

import { PanelLeft, Settings2, X } from "lucide-react";
import { type ReactNode } from "react";
import { feelingColor } from "@/lib/mood";
import { IconButton } from "../map-panel";
import { useMind } from "../mind-provider";
import { ThoughtsPanel, useTicker } from "../thoughts-panel";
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
