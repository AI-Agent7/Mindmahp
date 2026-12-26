"use client";

import { useState } from "react";
import { MapPanel } from "../map-panel";
import { MoodBadge } from "../mood-badge";
import { ThoughtsPanel } from "../thoughts-panel";
import { ChatsButton, HeaderTools, ThoughtCard, ThoughtsSheet, useReadouts, type Slots } from "./parts";

/**
 * The app's layout: his mind on a framed screen above the chat, so it grows
 * in view as you talk, with live readouts and his thoughts on a ticker. On
 * wide screens the readouts and the full thought log get their own column.
 */
export function MissionLayout({ slots }: { slots: Slots }) {
  const r = useReadouts();
  const [thoughts, setThoughts] = useState(false);
  // The map can take the whole screen, to explore it; the chat is one tap back.
  const [mapFull, setMapFull] = useState(false);
  const tiles = (
    <>
      <Readout label="Memories" value={r.memories} />
      <Readout label="Links" value={r.links} />
      <Readout
        label="Feeling"
        value={r.feeling ?? "—"}
        color={r.feelingColor ?? undefined}
      />
    </>
  );
  return (
    <div className="theme-mission flex h-dvh flex-col pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)]">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-cyan-400/15 px-2.5">
        <ChatsButton slots={slots} />
        <MoodBadge botName={slots.botName} />
        <span className="hidden font-mono text-[10px] uppercase tracking-[0.3em] text-cyan-300/70 sm:inline">Live mind</span>
        <HeaderTools slots={slots} className="ml-auto" />
      </header>
      <div className="flex min-h-0 flex-1 flex-col md:grid md:grid-cols-[280px_1fr_420px]">
        {/* Left column on wide screens: readouts and the full thought log. */}
        <aside className="hidden min-h-0 flex-col gap-3 border-r border-cyan-400/10 p-3 md:flex">
          <div className="grid grid-cols-3 gap-2">{tiles}</div>
          <div className="hud-frame min-h-0 flex-1 overflow-hidden rounded-lg">
            <ThoughtsPanel expanded onToggle={() => undefined} />
          </div>
        </aside>
        {/* The big screen. */}
        <div
          className={`relative p-2 md:h-auto md:p-3 ${mapFull ? "min-h-0 flex-1" : `shrink-0 ${slots.keyboardOpen ? "h-[30%]" : "h-[46%]"}`}`}
        >
          <div className="hud-frame map-screen relative h-full overflow-hidden rounded-lg">
            <MapPanel
              layout="mission"
              chrome="minimal"
              controlsClassName="right-2 top-2"
              expanded={mapFull}
              onToggleExpanded={() => setMapFull((v) => !v)}
            />
            {/* Short stacked lines, so it stays clear of the map switch on a phone
                even with thousands of memories. */}
            <span className="map-readout pointer-events-none absolute left-2.5 top-2.5 flex flex-col gap-px font-mono text-[9px] uppercase leading-tight tracking-[0.16em] text-cyan-200/60">
              <span>Live</span>
              <span>{r.memories.toLocaleString("en-US")} mem</span>
              <span>{r.links.toLocaleString("en-US")} links</span>
            </span>
          </div>
        </div>
        {/* Phone: his newest thought, readable while you chat, then the chat.
            (Memories and links are on the screen; his feeling is by his name.) */}
        <div className={`shrink-0 px-2 pb-2 md:hidden ${mapFull ? "hidden" : ""}`}>
          <ThoughtCard onOpen={() => setThoughts(true)} lines={slots.keyboardOpen ? 2 : 3} />
        </div>
        <main className={`min-h-0 flex-1 border-t border-cyan-400/10 md:block md:border-l md:border-t-0 ${mapFull ? "hidden" : ""}`}>
          {slots.chat}
        </main>
      </div>
      <ThoughtsSheet open={thoughts} onClose={() => setThoughts(false)} />
    </div>
  );
}

function Readout({ label, value, color }: { label: string; value: number | string; color?: string }) {
  return (
    <div className="hud-frame rounded-lg px-2 py-1.5">
      <div className="font-mono text-[9px] uppercase tracking-[0.2em] text-cyan-300/60">{label}</div>
      <div className="truncate font-mono text-base font-semibold capitalize tabular-nums text-white" style={color ? { color } : undefined}>
        {value}
      </div>
    </div>
  );
}
