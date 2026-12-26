"use client";

/**
 * Three whole-screen redesign concepts, for Samuel to choose from (picked
 * with ?ui=immersive | porthole | bento). Each one keeps every feature and
 * the map next to the chat, but composes the screen differently.
 */

import { Brain, ChevronDown, ChevronUp, Maximize2, MessageCircle, PanelLeft, Play, Settings2, Sparkles, X } from "lucide-react";
import { useState, type CSSProperties, type ReactNode } from "react";
import { LookSwitch, MapPanel } from "../map-panel";
import { MoodBadge } from "../mood-badge";
import { ThoughtsPanel, ago, useNow, useTicker } from "../thoughts-panel";
import { ThoughtsSheet, useReadouts, type Slots } from "./parts";

const fmt = (n: number) => n.toLocaleString("en-US");

function RoundButton({ label, onClick, children, className = "" }: { label: string; onClick: () => void; children: ReactNode; className?: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={`grid size-11 shrink-0 place-items-center rounded-full transition active:scale-95 ${className}`}
    >
      {children}
    </button>
  );
}

/* ────────────────────────────────────────────────────────────────────────
   1. Immersive: the mind is the whole screen. Everything else floats on it:
   round glass buttons, his thought as a subtitle, the chat as a glass sheet
   you pull up and down.
   ──────────────────────────────────────────────────────────────────────── */
export function ImmersiveLayout({ slots }: { slots: Slots }) {
  const [sheet, setSheet] = useState<"low" | "high">("low");
  const [mapFull, setMapFull] = useState(false);
  const [thoughts, setThoughts] = useState(false);
  const ticker = useTicker();
  const r = useReadouts();
  const high = sheet === "high" && !slots.keyboardOpen;
  // Typing: the sheet stops at about two thirds, so his mind stays in view above it.
  const height = slots.keyboardOpen ? "54%" : high ? "74%" : "50%";
  return (
    <div className="ui-immersive relative h-dvh overflow-hidden bg-black" style={{ "--sheet": mapFull ? "0%" : height } as CSSProperties}>
      {/* The mind, edge to edge, framed in the part the sheet leaves open. */}
      <div className={`map-screen absolute inset-x-0 bottom-[calc(var(--sheet)-1.75rem)] transition-[top,bottom] duration-500 md:top-0 md:bottom-0 ${mapFull || slots.keyboardOpen ? "top-0" : "top-[calc(env(safe-area-inset-top)+6.5rem)]"}`}>
        <MapPanel
          layout="mission"
          chrome="minimal"
          playback={mapFull}
          controls={mapFull}
          empty={false}
          expanded={mapFull}
          onToggleExpanded={() => setMapFull((v) => !v)}
          controlsClassName="left-1/2 -translate-x-1/2 top-[calc(env(safe-area-inset-top)+4.25rem)]"
        />
      </div>
      {/* Soft shade so floating text always reads. */}
      <div className={`pointer-events-none absolute inset-x-0 top-0 h-56 bg-gradient-to-b from-black/90 via-black/50 to-transparent ${slots.keyboardOpen ? "hidden" : ""}`} />

      {/* Floating top bar. */}
      <div className={`absolute inset-x-0 top-0 z-20 items-center gap-2 px-3 pt-[calc(env(safe-area-inset-top)+0.6rem)] md:flex ${slots.keyboardOpen ? "hidden" : "flex"}`}>
        <RoundButton label="Open chats" onClick={slots.openChats} className="glass text-white">
          <PanelLeft className="size-[18px]" />
        </RoundButton>
        <div className="glass mx-auto flex h-11 items-center rounded-full pl-2 pr-4">
          <MoodBadge botName={slots.botName} />
        </div>
        <RoundButton label={mapFull ? "Back to the chat" : "Explore the map"} onClick={() => setMapFull((v) => !v)} className="glass text-white">
          {mapFull ? <MessageCircle className="size-[18px]" /> : <Maximize2 className="size-[18px]" />}
        </RoundButton>
        <RoundButton label="Customize bot" onClick={slots.openSettings} className="glass text-white">
          <Settings2 className="size-[18px]" />
        </RoundButton>
      </div>

      {/* His thought, as a subtitle over his mind. */}
      {!mapFull && (
        <button
          type="button"
          onClick={() => setThoughts(true)}
          className={`absolute inset-x-6 top-[calc(env(safe-area-inset-top)+4.5rem)] z-10 mx-auto block max-w-xl text-center md:left-[360px] md:right-[480px] ${slots.keyboardOpen ? "hidden" : ""}`}
        >
          <span className="mb-1.5 flex items-center justify-center gap-1.5 text-[10px] font-medium uppercase tracking-[0.28em] text-white/55">
            <span className={`size-1.5 rounded-full ${ticker.live ? "animate-pulse-soft bg-glow-cyan" : "bg-white/40"}`} />
            {ticker.live ? "Thinking" : "On his mind"}
          </span>
          <span className="subtitle line-clamp-2 text-[16px] md:line-clamp-3 md:text-[17px] font-medium leading-snug text-white">{ticker.text}</span>
        </button>
      )}

      {/* Counts, quietly, bottom-left above the sheet. */}
      {!mapFull && !slots.keyboardOpen && (
        <div
          className="pointer-events-none absolute left-4 z-10 font-mono text-[10px] uppercase tracking-[0.2em] text-white/50 transition-all duration-500"
          style={{ bottom: `calc(${height} + 0.75rem)` }}
        >
          {fmt(r.memories)} memories · {fmt(r.links)} links
        </div>
      )}

      {/* The chat: a glass sheet. Tap the handle to raise or lower it. */}
      {!mapFull && (
        <section
          className="glass-sheet absolute inset-x-0 bottom-0 z-20 flex flex-col rounded-t-[28px] pb-[env(safe-area-inset-bottom)] transition-[height] duration-500 ease-[cubic-bezier(.2,.8,.2,1)] md:inset-x-auto md:bottom-4 md:right-4 md:top-20 md:h-auto! md:w-[440px] md:rounded-[28px]"
          style={{ height }}
        >
          <button
            type="button"
            onClick={() => setSheet((s) => (s === "high" ? "low" : "high"))}
            aria-label={high ? "Lower the chat" : "Raise the chat"}
            className="flex shrink-0 flex-col items-center gap-1 pb-1 pt-2.5 md:hidden"
          >
            <span className="h-1 w-10 rounded-full bg-white/30" />
          </button>
          <div className="min-h-0 flex-1">{slots.chat}</div>
        </section>
      )}

      {/* Wide screens: his thoughts float on the left. */}
      {!mapFull && (
        <aside className="glass-sheet absolute bottom-4 left-4 top-20 z-10 hidden w-[320px] overflow-hidden rounded-[28px] md:block">
          <ThoughtsPanel expanded onToggle={() => undefined} />
        </aside>
      )}
      <ThoughtsSheet open={thoughts} onClose={() => setThoughts(false)} />
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────────
   2. Porthole: conversation first, on light paper. His mind is a round
   window at the top, like a face you talk to; his thought is a caption
   under it. Tap the window to step inside the map.
   ──────────────────────────────────────────────────────────────────────── */
export function PortholeLayout({ slots }: { slots: Slots }) {
  const [mapFull, setMapFull] = useState(false);
  const [thoughts, setThoughts] = useState(false);
  const [growth, setGrowth] = useState(false);
  const [playbackEl, setPlaybackEl] = useState<HTMLDivElement | null>(null);
  const ticker = useTicker();
  const now = useNow(30_000);
  const r = useReadouts();
  const typing = slots.keyboardOpen;
  return (
    <div data-skin="paper" className="ui-porthole relative flex h-dvh flex-col overflow-hidden pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] md:grid md:grid-cols-2">
      {/* His side: name, the round window onto his mind, his thought. */}
      <section className="relative flex shrink-0 flex-col items-center md:h-dvh md:justify-center md:border-r md:border-[rgb(39_35_29/0.12)] md:px-8">
        <header className={`w-full items-center gap-1 px-2 pt-1 md:absolute md:inset-x-0 md:top-0 md:flex md:px-4 md:pt-4 ${typing ? "hidden" : "flex"}`}>
          <RoundButton label="Open chats" onClick={slots.openChats} className="text-ink-300 hover:bg-black/5">
            <PanelLeft className="size-[18px]" />
          </RoundButton>
          <div className="flex flex-1 items-baseline justify-center gap-2 md:hidden">
            <h1 className="font-[family-name:var(--font-newsreader)] text-[24px] italic leading-none tracking-tight text-white">{slots.botName}</h1>
            {r.feeling && <span className="font-mono text-[10px] uppercase tracking-[0.2em]" style={{ color: r.feelingColor ?? undefined }}>{r.feeling}</span>}
          </div>
          <span className="hidden flex-1 md:block" />
          <RoundButton label="Customize bot" onClick={slots.openSettings} className="text-ink-300 hover:bg-black/5">
            <Settings2 className="size-[18px]" />
          </RoundButton>
        </header>

        {/* The window. Big: nearly the phone's width, half the computer screen. */}
        <div
          className={`porthole-wrap relative mt-1 aspect-square shrink-0 md:mt-0 md:h-auto! md:w-[min(42vw,74vh)]! ${typing ? "mt-2" : "w-[min(92vw,48dvh)]"}`}
          style={typing ? { height: "52dvh" } : undefined}
        >
          <div className="porthole map-screen absolute inset-0 overflow-hidden rounded-full">
            <MapPanel layout="mission" chrome="minimal" controls={false} empty={false} round playback={growth} playbackTarget={growth ? playbackEl : null} />
            {r.memories === 0 && (
              <span className="pointer-events-none absolute inset-0 grid place-items-center px-10 text-center font-mono text-[10px] uppercase leading-relaxed tracking-[0.2em] text-white/45">
                An empty mind. Talk to me and watch it grow.
              </span>
            )}
          </div>
          {/* Controls ride on the rim of the window. */}
          <div className="absolute inset-x-0 -bottom-4 z-10 flex justify-center">
            <div className="porthole-bar flex items-center gap-0.5 rounded-full p-1">
              <LookSwitch layout="mission" className="rounded-full! bg-transparent! [&_button]:rounded-full!" />
              <button
                type="button"
                onClick={() => setGrowth((v) => !v)}
                aria-pressed={growth}
                className={`flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium transition ${growth ? "bg-white/15 text-white" : "text-white/60 hover:text-white"}`}
              >
                <Play className="size-3" /> Growth
              </button>
              <button type="button" aria-label="Full screen map" onClick={() => setMapFull(true)} className="grid size-7 place-items-center rounded-full text-white/60 hover:text-white">
                <Maximize2 className="size-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Growth playback, opened from the rim. */}
        <div className={`w-full max-w-md px-4 ${growth ? "mt-6" : "hidden"}`}>
          <div ref={setPlaybackEl} className="porthole-bar rounded-full px-2" />
        </div>

        <div className={`hidden flex-col items-center md:mt-8 md:flex`}>
          <h1 className="font-[family-name:var(--font-newsreader)] text-4xl italic leading-none tracking-tight text-white">{slots.botName}</h1>
          <p className="mt-2 font-mono text-[10px] uppercase tracking-[0.22em] text-ink-400">
            {r.feeling ? <span style={{ color: r.feelingColor ?? undefined }}>{r.feeling}</span> : "here"} · {fmt(r.memories)} memories · {fmt(r.links)} links
          </p>
        </div>
        {!typing && !growth && (
          <button type="button" onClick={() => setThoughts(true)} className="mt-6 w-full max-w-lg px-6 text-center md:mt-4">
            <span className="line-clamp-1 text-[14px] italic leading-snug text-ink-200 md:line-clamp-3 md:text-[17px]">“{ticker.text}”</span>
            <span className="mt-0.5 block font-mono text-[9px] uppercase tracking-[0.2em] text-ink-400">
              {ticker.live ? "thinking now" : ticker.at !== undefined ? `thought ${ago(ticker.at, now)}` : "his thoughts"} · see all
            </span>
          </button>
        )}
      </section>

      <main className={`min-h-0 flex-1 md:h-dvh ${typing ? "mt-6" : "mt-1"} md:mt-0`}>{slots.chat}</main>

      {/* Inside the map: the full screen, with the switch and playback. */}
      {mapFull && (
        <div className="map-screen fixed inset-0 z-30 bg-black animate-fade-in">
          <MapPanel layout="mission" chrome="minimal" controlsClassName="right-3 top-[calc(env(safe-area-inset-top)+0.75rem)]" />
          <button
            type="button"
            onClick={() => setMapFull(false)}
            className="absolute left-3 top-[calc(env(safe-area-inset-top)+0.75rem)] z-20 flex h-9 items-center gap-1.5 rounded-full bg-white/10 px-3 text-sm text-white backdrop-blur"
          >
            <X className="size-4" /> Back to {slots.botName}
          </button>
        </div>
      )}
      <ThoughtsSheet open={thoughts} onClose={() => setThoughts(false)} />
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────────
   3. Bento: a home screen of big rounded tiles with large type: the mind,
   what he's thinking, how he feels, the numbers, and the chat.
   ──────────────────────────────────────────────────────────────────────── */
export function BentoLayout({ slots }: { slots: Slots }) {
  const [mapFull, setMapFull] = useState(false);
  const [thoughts, setThoughts] = useState(false);
  const [tilesOpen, setTilesOpen] = useState(true);
  const ticker = useTicker();
  const r = useReadouts();
  const showTiles = tilesOpen && !slots.keyboardOpen;
  return (
    <div data-skin="bento" className="ui-bento flex h-dvh flex-col gap-2 overflow-hidden p-2 pt-[calc(env(safe-area-inset-top)+0.5rem)] pb-[calc(env(safe-area-inset-bottom)+0.5rem)] md:grid md:grid-cols-[1.35fr_1fr] md:grid-rows-[auto_1fr] md:gap-3 md:p-3">
      {/* Large title row. */}
      <header className={`items-center gap-2 px-2 pt-1 md:col-span-2 md:flex ${slots.keyboardOpen ? "hidden" : "flex shrink-0"}`}>
        <h1 className="flex-1 text-[30px] font-bold leading-none tracking-[-0.03em] text-white">{slots.botName}</h1>
        <RoundButton label="Open chats" onClick={slots.openChats} className="tile-soft text-white">
          <PanelLeft className="size-[18px]" />
        </RoundButton>
        <RoundButton label="Customize bot" onClick={slots.openSettings} className="tile-soft text-white">
          <Settings2 className="size-[18px]" />
        </RoundButton>
      </header>

      <div className={`flex min-h-0 flex-col gap-2 md:gap-3 ${mapFull ? "flex-1" : "shrink-0"} md:min-h-0`}>
        {/* The mind tile. */}
        <section className={`tile map-screen relative overflow-hidden ${mapFull ? "flex-1" : slots.keyboardOpen ? "h-[34dvh]" : "h-[30dvh]"} md:h-auto md:flex-1`}>
          <MapPanel
            layout="mission"
            chrome="minimal"
            empty={false}
            playback={mapFull}
            expanded={mapFull}
            onToggleExpanded={() => setMapFull((v) => !v)}
            controlsClassName="right-3 top-3"
          />
          <div className="pointer-events-none absolute left-4 top-3.5">
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-white/55">Mind</p>
            <p className="text-2xl font-bold tabular-nums tracking-tight text-white">{fmt(r.memories)}</p>
          </div>
        </section>
        {/* Thought + feeling tiles. */}
        {!mapFull && (
          <div className={`grid grid-cols-[1.6fr_1fr] gap-2 transition-all duration-500 md:gap-3 ${showTiles ? "" : "hidden md:grid"}`}>
            <button type="button" onClick={() => setThoughts(true)} className="tile tile-accent flex flex-col p-3.5 text-left md:min-h-28 md:p-4">
              <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-black/55">
                <Brain className="size-3.5" />
                {ticker.live ? "Thinking" : "Thought"}
              </span>
              <span className="mt-1 line-clamp-2 text-[14px] font-semibold leading-snug text-black md:line-clamp-5 md:text-lg">{ticker.text}</span>
            </button>
            <div className="tile flex flex-col justify-between gap-1 p-3.5 md:p-4">
              <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-white/50">Feels</span>
              <span className="hidden size-9 rounded-full md:block" style={{ background: r.feelingColor ?? "#8b7cff", boxShadow: `0 0 24px ${r.feelingColor ?? "#8b7cff"}` }} />
              <span className="text-lg font-bold capitalize leading-none text-white">{r.feeling ?? "Calm"}</span>
              <span className="text-[11px] text-white/45">{fmt(r.links)} links</span>
            </div>
          </div>
        )}
      </div>

      {/* The chat tile. */}
      {!mapFull && (
        <section className="tile relative flex min-h-0 flex-1 flex-col overflow-hidden md:row-start-2 md:col-start-2">
          <button
            type="button"
            onClick={() => setTilesOpen((v) => !v)}
            className="flex shrink-0 items-center gap-2 px-4 pb-1 pt-3 text-left md:pointer-events-none"
          >
            <Sparkles className="size-4 text-glow-violet" />
            <span className="flex-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-white/55">Chat</span>
            <span className="text-white/40 md:hidden">{showTiles ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}</span>
          </button>
          <div className="min-h-0 flex-1">{slots.chat}</div>
        </section>
      )}
      <ThoughtsSheet open={thoughts} onClose={() => setThoughts(false)} />
    </div>
  );
}
