"use client";

import { feelingColor } from "@/lib/mood";
import { getToolName, isToolUIPart } from "ai";
import { Brain, Check, ChevronDown, ChevronUp, Loader2, Moon, Pause, Play, Sparkles, PenLine } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Thought } from "@/lib/mind/types";
import { describeTool, NodeChip } from "./message";
import { useMind } from "./mind-provider";
import { useThoughts, type ReplyTrace } from "./thoughts-provider";

export function ago(iso: string | number, now: number) {
  const ms = now - (typeof iso === "number" ? iso : new Date(iso).getTime());
  const m = Math.round(ms / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return new Date(iso).toLocaleDateString([], { month: "short", day: "numeric" });
}

export function useNow(ms = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

function Caret() {
  return <span className="ml-0.5 inline-block h-[1em] w-[2px] translate-y-[2px] animate-pulse-soft bg-glow-cyan" aria-hidden />;
}

function Chips({ ids }: { ids: string[] }) {
  const { graph } = useMind();
  const nodes = ids.map((id) => graph.nodes.find((n) => n.id === id)).filter((n) => n !== undefined);
  if (!nodes.length) return null;
  return (
    <div className="mt-1.5 flex flex-wrap gap-1">
      {nodes.map((n) => (
        <NodeChip key={n.id} id={n.id} label={n.label} />
      ))}
    </div>
  );
}

interface Step {
  key: string;
  icon: ReactNode;
  title: string;
  body?: string;
  ids?: string[];
  state: "running" | "done";
}

/** The real steps of a reply, in the order they happened. Nothing invented. */
export function replySteps(trace: ReplyTrace): Step[] {
  const steps: Step[] = [];
  const recalled = trace.message.metadata?.recalled ?? [];
  if (recalled.length) {
    steps.push({
      key: "recalled",
      icon: <Brain className="size-3.5" />,
      title: `Brought up ${recalled.length} related ${recalled.length === 1 ? "memory" : "memories"}`,
      ids: recalled,
      state: "done",
    });
  }
  const parts = trace.message.parts;
  parts.forEach((part, k) => {
    const isLastPart = k === parts.length - 1;
    if (part.type === "reasoning") {
      if (!part.text.trim()) return;
      steps.push({
        key: `r${k}`,
        icon: <Sparkles className="size-3.5" />,
        title: "Thinking it through",
        body: part.text.trim(),
        state: trace.streaming && part.state === "streaming" ? "running" : "done",
      });
    } else if (isToolUIPart(part)) {
      const view = describeTool(
        getToolName(part),
        part.input as Record<string, unknown> | undefined,
        part.output as Record<string, unknown> | undefined,
      );
      const done = part.state === "output-available" || part.state === "output-error";
      steps.push({
        key: part.toolCallId,
        icon: view.icon,
        title: done ? view.done : view.running,
        ids: view.chips?.map((c) => c.id).filter((id): id is string => Boolean(id)),
        state: done || !trace.streaming ? "done" : "running",
      });
    } else if (part.type === "text" && part.text.trim()) {
      const prev = steps[steps.length - 1];
      if (prev?.key.startsWith("answer")) return;
      steps.push({
        key: `answer${k}`,
        icon: <PenLine className="size-3.5" />,
        title: trace.streaming && isLastPart ? "Writing the answer" : "Answered",
        state: trace.streaming && isLastPart ? "running" : "done",
      });
    }
  });
  if (trace.streaming && steps.length === 0) {
    steps.push({ key: "start", icon: <Brain className="size-3.5" />, title: "Reading your message", state: "running" });
  }
  return steps;
}

function StepRow({ step }: { step: Step }) {
  return (
    <li className="relative pl-6">
      <span
        className={`absolute left-0 top-0.5 grid size-4 place-items-center rounded-full ${
          step.state === "running" ? "bg-glow-cyan/15 text-glow-cyan" : "bg-white/5 text-ink-300"
        }`}
      >
        {step.state === "running" ? <Loader2 className="size-2.5 animate-spin" /> : <Check className="size-2.5" />}
      </span>
      <p className="flex items-center gap-1.5 text-[12px] font-medium text-ink-100">
        <span className="text-ink-300">{step.icon}</span>
        {step.title}
      </p>
      {step.body && (
        <p className="mt-1 whitespace-pre-wrap text-[12px] leading-relaxed text-ink-300">
          {step.body}
          {step.state === "running" && <Caret />}
        </p>
      )}
      {step.ids && step.ids.length > 0 && <Chips ids={step.ids} />}
    </li>
  );
}

function ReplyCard({ trace, now }: { trace: ReplyTrace; now: number }) {
  const steps = replySteps(trace);
  // While he's working, keep the newest step in view.
  const end = useRef<HTMLSpanElement>(null);
  const last = steps[steps.length - 1];
  const progress = `${steps.length}:${last?.body?.length ?? 0}:${last?.state}`;
  useEffect(() => {
    if (trace.streaming) end.current?.scrollIntoView({ block: "nearest" });
  }, [progress, trace.streaming]);
  return (
    <section aria-label="How he's reaching his answer" className="rounded-xl border border-glow-cyan/15 bg-glow-cyan/[0.04] p-3">
      <header className="mb-2 flex items-baseline justify-between gap-2">
        <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-glow-cyan/90">
          {trace.streaming ? "Working out the answer" : "How I got to my last answer"}
        </h3>
        <span className="shrink-0 text-[10px] text-ink-400">{trace.streaming ? "live" : ago(trace.startedAt, now)}</span>
      </header>
      {trace.question && <p className="mb-2 line-clamp-2 text-[12px] italic text-ink-300">“{trace.question}”</p>}
      <ol className="space-y-2.5">
        {steps.map((s) => (
          <StepRow key={s.key} step={s} />
        ))}
      </ol>
      <span ref={end} aria-hidden />
    </section>
  );
}

function MuseCard({ text, ids, streaming, at, now }: { text: string; ids: string[]; streaming: boolean; at: number; now: number }) {
  return (
    <section aria-label="What he's thinking right now" className="rounded-xl border border-glow-violet/20 bg-glow-violet/[0.06] p-3">
      <header className="mb-1.5 flex items-baseline justify-between gap-2">
        <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-glow-violet">
          {streaming ? "Thinking to himself" : "Latest thought"}
        </h3>
        <span className="shrink-0 text-[10px] text-ink-400">{streaming ? "live" : ago(at, now)}</span>
      </header>
      <p className="text-[13px] leading-relaxed text-ink-100">
        {text || (streaming ? "" : "…")}
        {streaming && <Caret />}
      </p>
      <Chips ids={ids} />
    </section>
  );
}

function JournalEntry({ t, now }: { t: Thought; now: number }) {
  return (
    <li className="border-l border-white/10 pl-3">
      <p className="text-[12.5px] leading-relaxed text-ink-200">{t.text}</p>
      <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-ink-300">
        {t.trigger === "scheduled" && <Moon className="size-3" />}
        {t.trigger === "scheduled" ? "while you were away · " : ""}
        {t.kind === "self" ? "about himself · " : t.kind === "thread" ? "picking up an earlier thought · " : ""}
        {ago(t.createdAt, now)}
        {t.feeling && (
          <span className="inline-flex items-center gap-1" style={{ color: feelingColor(t.feeling) }}>
            · <span className="size-1.5 rounded-full" style={{ background: feelingColor(t.feeling) }} aria-hidden />
            {t.feeling}
          </span>
        )}
      </p>
      <Chips ids={t.nodeIds} />
    </li>
  );
}

/** One line of what's on his mind right now, for the collapsed phone strip. */
export function useTicker() {
  const { muse, reply, journal } = useThoughts();
  if (reply?.streaming) {
    const steps = replySteps(reply);
    const last = steps[steps.length - 1];
    return { live: true, text: last?.body ? last.body : last?.title ?? "Reading your message" };
  }
  if (muse?.streaming) return { live: true, text: muse.text || "…" };
  if (muse?.text) return { live: false, text: muse.text, at: muse.startedAt as string | number };
  const last = journal[0];
  if (last) return { live: false, text: last.text, at: last.createdAt as string | number, feeling: last.feeling };
  return { live: false, text: "Nothing on my mind yet. Give me a minute of quiet." };
}

export function ThoughtsPanel({
  compact = false,
  expanded,
  onToggle,
}: {
  /** Phone layout: a one-line strip that opens into the full section. */
  compact?: boolean;
  expanded: boolean;
  onToggle: () => void;
}) {
  const { journal, muse, reply, paused, setPaused, nextAt, thinkNow } = useThoughts();
  const { graph } = useMind();
  const now = useNow(compact ? 30_000 : 15_000);
  const ticker = useTicker();
  const live = ticker.live;

  // Keep the newest line in view while it streams.
  const tickerRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const el = tickerRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [ticker.text]);

  const status = live
    ? "thinking"
    : paused
      ? "paused"
      : graph.nodes.length === 0
        ? "waiting for memories"
        : nextAt && nextAt > now
          ? `next thought in ~${Math.max(1, Math.round((nextAt - now) / 60_000))} min`
          : "drifts off when it's quiet";

  const header = (
    <div className="flex h-9 shrink-0 items-center gap-2 px-3">
      <span className={`relative grid size-5 place-items-center rounded-full ${live ? "text-glow-cyan" : "text-glow-violet"}`}>
        <Brain className="size-4" />
        {live && <span className="absolute inset-0 animate-ping rounded-full bg-glow-cyan/25" aria-hidden />}
      </span>
      <h2 className="text-sm font-semibold text-white">Thoughts</h2>
      <span className={`truncate text-[11px] ${live ? "text-glow-cyan" : "text-ink-400"}`}>{status}</span>
      <div className="ml-auto flex items-center gap-0.5">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setPaused(!paused);
          }}
          aria-label={paused ? "Let him think on his own" : "Pause his own thinking"}
          title={paused ? "Let him think on his own" : "Pause his own thinking"}
          className="grid size-7 place-items-center rounded-md text-ink-300 hover:bg-white/5 hover:text-white"
        >
          {paused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}
        </button>
        <button
          type="button"
          onClick={onToggle}
          aria-label={expanded ? "Shrink thoughts" : "Open thoughts"}
          aria-expanded={expanded}
          className="grid size-7 place-items-center rounded-md text-ink-300 hover:bg-white/5 hover:text-white"
        >
          {/* The phone strip opens downward; the desktop section opens upward. */}
          {(compact ? expanded : !expanded) ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
        </button>
      </div>
    </div>
  );

  if (compact && !expanded) {
    return (
      <section aria-label="Thoughts" className="flex shrink-0 flex-col border-b border-white/5 bg-ink-950/60">
        {header}
        <button type="button" onClick={onToggle} className="block px-3 pb-2 text-left" aria-label="Open thoughts">
          <p
            ref={tickerRef}
            className={`line-clamp-2 text-[12.5px] leading-snug ${live ? "text-ink-100" : "italic text-ink-300"}`}
          >
            {ticker.text}
            {live && <Caret />}
          </p>
          {journal.length > 1 && (
            <span className="mt-1 inline-block text-[11px] font-medium text-glow-violet">
              See all {journal.length} thoughts
            </span>
          )}
        </button>
      </section>
    );
  }

  const showReply = reply && (reply.streaming || !muse || reply.startedAt > muse.startedAt);
  const pastThoughts = muse && !muse.streaming ? journal.filter((t) => t.text !== muse.text.trim()) : journal;

  return (
    <section aria-label="Thoughts" className="flex h-full min-h-0 flex-col bg-ink-950/60">
      {header}
      {!(compact || expanded) ? null : (
        <div className="scroll-thin min-h-0 flex-1 space-y-3 overflow-y-auto px-3 pb-3">
          {showReply && <ReplyCard trace={reply} now={now} />}
          {muse && <MuseCard text={muse.text} ids={muse.nodeIds} streaming={muse.streaming} at={muse.startedAt} now={now} />}
          {reply && !showReply && <ReplyCard trace={reply} now={now} />}
          {pastThoughts.length > 0 ? (
            <div>
              <h3 className="mb-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-400">Journal</h3>
              <ul className="space-y-3">
                {pastThoughts.slice(0, 30).map((t) => (
                  <JournalEntry key={t.id} t={t} now={now} />
                ))}
              </ul>
            </div>
          ) : (
            !muse &&
            !reply && (
              <p className="text-[12px] leading-relaxed text-ink-300">
                When you stop chatting for a minute, he thinks to himself about what he remembers, and you can watch it here word
                by word. While you chat, this shows how he works out each answer.
              </p>
            )
          )}
          {!muse?.streaming && !paused && graph.nodes.length > 0 && (
            <button
              type="button"
              onClick={thinkNow}
              className="text-[11px] font-medium text-glow-violet underline-offset-2 hover:underline"
            >
              Think about something now
            </button>
          )}
          <p className="pt-1 text-[10px] leading-relaxed text-ink-400">
            Thoughts are musings, not memories: they never change his mindmap. The thinking steps are Gemini&apos;s own summary
            of its reasoning; Google doesn&apos;t share every raw thought.
          </p>
        </div>
      )}
    </section>
  );
}
