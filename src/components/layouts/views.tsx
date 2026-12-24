"use client";

import { Brain, ChevronDown, ChevronUp, Maximize2, MessageCircle, MessagesSquare, Network, X } from "lucide-react";
import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { IconButton, LookSwitch, MapPanel } from "../map-panel";
import { MoodBadge } from "../mood-badge";
import { ThoughtsPanel } from "../thoughts-panel";
import { ChatsButton, HeaderTools, ThoughtLine, ThoughtsSheet, useReadouts, useSheet, type Slots } from "./parts";

/* ──────────────────────────────────────────────────────────────────────────
 * 1 · Mission control: a control room. The mind on a framed big screen,
 * live readouts, his thoughts on a ticker, the chat as the comms channel.
 * ────────────────────────────────────────────────────────────────────────── */
export function MissionLayout({ slots }: { slots: Slots }) {
  const r = useReadouts();
  const [thoughts, setThoughts] = useState(false);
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
    <div className="theme-mission flex h-dvh flex-col pb-[env(safe-area-inset-bottom)]">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-cyan-400/15 px-2.5">
        <ChatsButton slots={slots} />
        <MoodBadge botName={slots.botName} />
        <span className="hidden font-mono text-[10px] uppercase tracking-[0.3em] text-cyan-300/70 sm:inline">Mission control</span>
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
        <div className={`relative shrink-0 p-2 md:h-auto md:p-3 ${slots.keyboardOpen ? "h-[30%]" : "h-[42%]"}`}>
          <div className="hud-frame relative h-full overflow-hidden rounded-lg">
            <MapPanel layout="mission" chrome="minimal" playback={false} controlsClassName="right-2 top-2" />
            <span className="pointer-events-none absolute bottom-2 left-2.5 font-mono text-[9px] uppercase tracking-[0.25em] text-cyan-200/60">
              Live · {r.memories} mem · {r.links} links
            </span>
          </div>
        </div>
        {/* Phone: readouts and the ticker under the screen, then the comms. */}
        <div className="shrink-0 space-y-2 px-2 pb-2 md:hidden">
          {!slots.keyboardOpen && <div className="grid grid-cols-3 gap-2">{tiles}</div>}
          <div className="hud-frame rounded-lg px-2.5 py-2 font-mono text-[11px] text-cyan-50/90">
            <ThoughtLine onOpen={() => setThoughts(true)} />
          </div>
        </div>
        <main className="min-h-0 flex-1 border-t border-cyan-400/10 md:border-l md:border-t-0">{slots.chat}</main>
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

/* ──────────────────────────────────────────────────────────────────────────
 * 2 · Immersive: the mind is the whole screen. The chat floats over it on
 * glass and folds away; his thoughts drift by in a bubble.
 * ────────────────────────────────────────────────────────────────────────── */
export function ImmersiveLayout({ slots }: { slots: Slots }) {
  const [chatOpen, setChatOpen] = useState(true);
  const [thoughts, setThoughts] = useState(false);
  return (
    <div className="relative h-dvh overflow-hidden bg-black">
      {/* On a phone the map sits in the part the chat doesn't cover, so the mind isn't hidden behind it. */}
      <div className={`absolute inset-x-0 top-0 transition-[bottom] duration-300 md:bottom-0 ${chatOpen ? (slots.keyboardOpen ? "bottom-[58%]" : "bottom-[46%]") : "bottom-0"}`}>
        <MapPanel layout="immersive" chrome="minimal" playback={false} controlsClassName="right-3 top-[calc(env(safe-area-inset-top)+3.5rem)]" />
      </div>
      <header className="pointer-events-none absolute inset-x-0 top-0 z-10 flex h-14 items-center gap-2 bg-gradient-to-b from-black/70 to-transparent px-2.5 pt-[env(safe-area-inset-top)]">
        <div className="pointer-events-auto flex items-center gap-1">
          <ChatsButton slots={slots} />
          <MoodBadge botName={slots.botName} />
        </div>
        <HeaderTools slots={slots} className="pointer-events-auto ml-auto" />
      </header>
      <div className="absolute left-3 top-[calc(env(safe-area-inset-top)+3.6rem)] z-10 max-w-[min(60%,360px)]">
        <div className="rounded-2xl rounded-tl-sm border border-white/10 bg-black/45 px-3 py-2 text-xs text-ink-100 backdrop-blur-md">
          <ThoughtLine lines={2} onOpen={() => setThoughts(true)} />
        </div>
      </div>
      {chatOpen ? (
        <div
          className={`glass-chat absolute inset-x-0 bottom-0 z-10 flex flex-col pb-[env(safe-area-inset-bottom)] md:inset-x-auto md:bottom-4 md:right-4 md:top-20 md:h-auto md:w-[420px] md:rounded-2xl ${
            slots.keyboardOpen ? "h-[62%]" : "h-[52%]"
          } rounded-t-2xl`}
        >
          <button
            type="button"
            onClick={() => setChatOpen(false)}
            className="flex h-7 shrink-0 items-center justify-center gap-1 text-[11px] text-ink-300"
            aria-label="Fold the chat away"
          >
            <ChevronDown className="size-3.5" /> Hide chat
          </button>
          <div className="min-h-0 flex-1">{slots.chat}</div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setChatOpen(true)}
          className="absolute bottom-[calc(env(safe-area-inset-bottom)+1rem)] left-1/2 z-10 flex h-11 -translate-x-1/2 items-center gap-2 rounded-full border border-white/15 bg-black/55 px-5 text-sm text-white backdrop-blur-md"
        >
          <MessageCircle className="size-4" /> Chat with {slots.botName}
        </button>
      )}
      <ThoughtsSheet open={thoughts} onClose={() => setThoughts(false)} />
    </div>
  );
}

/* ──────────────────────────────────────────────────────────────────────────
 * 3 · App tabs: like a phone app. Chat, Mind, Thoughts and Chats each get
 * the whole screen, with a tab bar at the bottom (a rail on wide screens).
 * ────────────────────────────────────────────────────────────────────────── */
type Tab = "chat" | "mind" | "thoughts" | "chats";
const TABS: { id: Tab; label: string; Icon: typeof MessageCircle }[] = [
  { id: "chat", label: "Chat", Icon: MessageCircle },
  { id: "mind", label: "Mind", Icon: Network },
  { id: "thoughts", label: "Thoughts", Icon: Brain },
  { id: "chats", label: "Chats", Icon: MessagesSquare },
];

export function TabsLayout({ slots }: { slots: Slots }) {
  const [tab, setTab] = useState<Tab>("chat");
  const r = useReadouts();
  const title = { chat: slots.botName, mind: "Mind", thoughts: "Thoughts", chats: "Chats" }[tab];
  const sub = {
    chat: r.feeling ? `Feeling ${r.feeling}` : "Ready to talk",
    mind: `${r.memories} memories · ${r.links} connections`,
    thoughts: `${r.thoughts} thoughts so far`,
    chats: "Your conversations",
  }[tab];
  return (
    <div className="flex h-dvh flex-col bg-ink-950 md:flex-row">
      <nav
        aria-label="Sections"
        className={`order-2 flex shrink-0 justify-around border-t border-white/10 bg-ink-900/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:order-none md:w-20 md:flex-col md:justify-start md:gap-1 md:border-r md:border-t-0 md:pt-4 ${
          slots.keyboardOpen ? "hidden md:flex" : ""
        }`}
      >
        {TABS.map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            aria-current={tab === id ? "page" : undefined}
            className={`flex h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[10px] font-medium md:flex-none ${
              tab === id ? "text-glow-cyan" : "text-ink-400"
            }`}
          >
            <Icon className="size-5" />
            {label}
          </button>
        ))}
      </nav>
      <div className="flex min-h-0 flex-1 flex-col">
        <header className="flex shrink-0 items-end gap-2 px-4 pb-2 pt-[calc(env(safe-area-inset-top)+0.75rem)]">
          <div className="min-w-0">
            <h1 className="truncate text-2xl font-bold tracking-tight text-white">{title}</h1>
            <p className="truncate text-xs text-ink-400">{sub}</p>
          </div>
          <div className="ml-auto flex items-center gap-1 pb-1">
            {tab === "chat" && <MoodBadge botName="" />}
            <HeaderTools slots={slots} />
          </div>
        </header>
        <div className="relative min-h-0 flex-1">
          {/* The chat stays mounted so a reply keeps going while you look elsewhere. */}
          <div className={`absolute inset-0 ${tab === "chat" ? "" : "invisible"}`}>{slots.chat}</div>
          {tab === "mind" && (
            <div className="absolute inset-0 border-t border-white/5">
              <MapPanel layout="tabs" />
            </div>
          )}
          {tab === "thoughts" && (
            <div className="absolute inset-0 border-t border-white/5">
              <ThoughtsPanel expanded onToggle={() => setTab("chat")} />
            </div>
          )}
          {tab === "chats" && <div className="absolute inset-0 border-t border-white/5" onClick={() => setTab("chat")}>{slots.sidebar}</div>}
        </div>
      </div>
    </div>
  );
}

/* ──────────────────────────────────────────────────────────────────────────
 * 4 · Bottom sheet: the mind fills the screen and the chat slides up over
 * it, like a maps app. Drag or tap the handle to move it.
 * ────────────────────────────────────────────────────────────────────────── */
const SNAP_HEIGHTS = ["9.5rem", "52%", "88%"] as const;

export function SheetLayout({ slots }: { slots: Slots }) {
  const [snap, setSnap] = useSheet(slots.keyboardOpen);
  const [thoughts, setThoughts] = useState(false);
  const drag = useRef<{ y: number; moved: boolean } | null>(null);
  const onDown = (e: ReactPointerEvent) => {
    drag.current = { y: e.clientY, moved: false };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onMove = (e: ReactPointerEvent) => {
    if (drag.current && Math.abs(e.clientY - drag.current.y) > 8) drag.current.moved = true;
  };
  const onUp = (e: ReactPointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    const dy = e.clientY - d.y;
    if (!d.moved) setSnap(snap === 2 ? 0 : ((snap + 1) as 0 | 1 | 2));
    else if (dy < -30) setSnap(Math.min(2, snap + (dy < -220 ? 2 : 1)) as 0 | 1 | 2);
    else if (dy > 30) setSnap(Math.max(0, snap - (dy > 220 ? 2 : 1)) as 0 | 1 | 2);
  };
  return (
    <div className="relative h-dvh overflow-hidden bg-ink-950">
      <div className={`absolute inset-x-0 top-0 transition-[bottom] duration-300 md:bottom-0 ${snap === 0 ? "bottom-[8.5rem]" : "bottom-[46%]"}`}>
        <MapPanel layout="sheet" chrome="minimal" playback={false} controlsClassName="right-3 top-[calc(env(safe-area-inset-top)+3.75rem)]" />
      </div>
      <header className="absolute inset-x-3 top-[calc(env(safe-area-inset-top)+0.5rem)] z-10 flex h-11 items-center gap-1 rounded-2xl border border-white/10 bg-ink-900/70 px-1.5 backdrop-blur-md">
        <ChatsButton slots={slots} />
        <MoodBadge botName={slots.botName} />
        <HeaderTools slots={slots} className="ml-auto" />
      </header>
      <div
        className="absolute inset-x-0 bottom-0 z-10 mx-auto flex max-w-2xl flex-col rounded-t-3xl border border-white/10 bg-ink-900/92 pb-[env(safe-area-inset-bottom)] shadow-[0_-12px_40px_rgba(0,0,0,0.5)] backdrop-blur-xl transition-[height] duration-300 ease-out"
        style={{ height: SNAP_HEIGHTS[snap] }}
      >
        <div
          className="shrink-0 cursor-grab touch-none select-none px-4 pb-1.5 pt-2"
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          role="button"
          tabIndex={0}
          aria-label={snap === 2 ? "Lower the chat" : "Raise the chat"}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") setSnap(snap === 2 ? 0 : ((snap + 1) as 0 | 1 | 2));
          }}
        >
          <div className="mx-auto mb-2 h-1.5 w-10 rounded-full bg-white/25" />
          <div className="flex items-center gap-2 text-xs text-ink-200">
            <span className="font-semibold text-white">Chat</span>
            {snap === 2 ? <ChevronDown className="size-3.5 text-ink-400" /> : <ChevronUp className="size-3.5 text-ink-400" />}
          </div>
        </div>
        <div className="shrink-0 px-4 pb-1.5 text-xs text-ink-200" onPointerDown={(e) => e.stopPropagation()}>
          <ThoughtLine onOpen={() => setThoughts(true)} />
        </div>
        <div className="min-h-0 flex-1">{slots.chat}</div>
      </div>
      <ThoughtsSheet open={thoughts} onClose={() => setThoughts(false)} />
    </div>
  );
}

/* ──────────────────────────────────────────────────────────────────────────
 * 5 · Journal: his thoughts come first, set like a diary. The mind looks
 * out of a round window; open it to explore. The chat sits underneath.
 * ────────────────────────────────────────────────────────────────────────── */
export function JournalLayout({ slots }: { slots: Slots }) {
  const [mapOpen, setMapOpen] = useState(false);
  const [thoughts, setThoughts] = useState(false);
  return (
    <div className="journal-backdrop flex h-dvh flex-col pb-[env(safe-area-inset-bottom)]">
      <header className="flex h-12 shrink-0 items-center gap-2 px-2.5">
        <ChatsButton slots={slots} />
        <span className="font-serif text-lg italic text-amber-50/90">{slots.botName}&rsquo;s journal</span>
        <HeaderTools slots={slots} className="ml-auto" />
      </header>
      <div className="flex min-h-0 flex-1 flex-col md:grid md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section
          className={`shrink-0 px-3 md:flex md:min-h-0 md:flex-col md:border-r md:border-amber-100/10 md:px-6 ${slots.keyboardOpen ? "hidden md:flex" : ""}`}
          aria-label="Journal"
        >
          <div className="flex items-start gap-3 md:flex-col md:items-center md:gap-4 md:pt-4">
            <div className="flex shrink-0 flex-col items-center gap-1.5">
              <div className="porthole relative size-[38vw] max-h-44 max-w-44 overflow-hidden rounded-full md:size-72 md:max-h-none md:max-w-none">
                <MapPanel layout="journal" chrome="minimal" playback={false} controlsClassName="hidden" />
                <button
                  type="button"
                  onClick={() => setMapOpen(true)}
                  aria-label="Open his mind full screen"
                  className="absolute bottom-2 left-1/2 grid size-7 -translate-x-1/2 place-items-center rounded-full bg-black/55 text-white backdrop-blur"
                >
                  <Maximize2 className="size-3.5" />
                </button>
              </div>
              <LookSwitch layout="journal" className="bg-amber-50/[0.06]" />
            </div>
            <div className="min-w-0 flex-1 pt-1 md:w-full md:max-w-xl md:flex-1 md:overflow-hidden">
              <div className="mb-1 flex items-center gap-2">
                <MoodBadge botName="" />
                <span className="text-[10px] uppercase tracking-[0.25em] text-amber-100/50">On his mind</span>
              </div>
              <ThoughtLine
                lines={6}
                label={false}
                onOpen={() => setThoughts(true)}
                className="font-serif text-[15px] leading-snug text-amber-50 md:text-xl md:leading-relaxed"
              />
              <button type="button" onClick={() => setThoughts(true)} className="mt-1.5 text-xs text-amber-200/70 underline underline-offset-2">
                Read the whole journal
              </button>
            </div>
          </div>
          <div className="hidden min-h-0 flex-1 overflow-hidden pt-4 md:block">
            <ThoughtsPanel expanded onToggle={() => undefined} />
          </div>
        </section>
        <main className="mt-2 min-h-0 flex-1 border-t border-amber-100/10 md:mt-0 md:border-t-0">{slots.chat}</main>
      </div>
      {mapOpen && (
        <div className="fixed inset-0 z-40 flex flex-col bg-black pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)]">
          <div className="flex h-12 shrink-0 items-center px-2">
            <span className="pl-2 font-serif text-base italic text-amber-50">His mind</span>
            <IconButton label="Close" onClick={() => setMapOpen(false)} className="ml-auto">
              <X className="size-4" />
            </IconButton>
          </div>
          <div className="min-h-0 flex-1">
            <MapPanel layout="journal" />
          </div>
        </div>
      )}
      <ThoughtsSheet open={thoughts} onClose={() => setThoughts(false)} />
    </div>
  );
}

/* ──────────────────────────────────────────────────────────────────────────
 * 6 · Studio light: a bright, paper-like workspace. The mind is a framed
 * plate on the desk; his thoughts are a note card; the chat is on paper.
 * ────────────────────────────────────────────────────────────────────────── */
export function StudioLayout({ slots }: { slots: Slots }) {
  const [noteOpen, setNoteOpen] = useState(false);
  const expanded = noteOpen && !slots.keyboardOpen;
  return (
    <div className="theme-paper paper-backdrop flex h-dvh flex-col pb-[env(safe-area-inset-bottom)]">
      <header className="flex h-12 shrink-0 items-center gap-2 px-2.5">
        <ChatsButton slots={slots} />
        <MoodBadge botName={slots.botName} />
        <HeaderTools slots={slots} className="ml-auto" />
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-2 px-2.5 pb-2 md:flex-row md:gap-3 md:px-4 md:pb-4">
        <div className={`paper-card min-h-0 shrink-0 overflow-hidden rounded-2xl md:h-auto md:flex-[1.4] ${slots.keyboardOpen ? "h-[30%]" : expanded ? "h-[30%]" : "h-[44%]"}`}>
          <MapPanel layout="studio" />
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-2 md:gap-3">
          <div className={`paper-card shrink-0 overflow-hidden rounded-2xl md:hidden ${expanded ? "h-[45%]" : ""}`}>
            <ThoughtsPanel compact expanded={expanded} onToggle={() => setNoteOpen((v) => !v)} />
          </div>
          <div className="paper-card hidden h-[38%] min-h-48 shrink-0 overflow-hidden rounded-2xl md:block">
            <ThoughtsPanel expanded onToggle={() => undefined} />
          </div>
          <main className="paper-card min-h-0 flex-1 overflow-hidden rounded-2xl">{slots.chat}</main>
        </div>
      </div>
    </div>
  );
}
