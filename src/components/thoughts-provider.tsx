"use client";

import type { Mood } from "@/lib/mood";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { MindUIMessage } from "@/lib/ai/agent";
import { api } from "@/lib/client/api";
import type { Thought } from "@/lib/mind/types";
import { useMind } from "./mind-provider";

/** How long nobody must be chatting before he drifts off into a thought. */
const IDLE_MS = 75_000;
/** The server enforces its own gap; this just avoids pointless requests. */
const CLIENT_GAP_MS = 6 * 60_000;
const PAUSE_KEY = "mindmahp:thinking-paused";

export interface LiveMuse {
  text: string;
  nodeIds: string[];
  streaming: boolean;
  startedAt: number;
}

export interface ReplyTrace {
  message: MindUIMessage;
  question: string;
  streaming: boolean;
  startedAt: number;
}

interface ThoughtsValue {
  journal: Thought[];
  muse: LiveMuse | null;
  reply: ReplyTrace | null;
  paused: boolean;
  setPaused: (paused: boolean) => void;
  /** When the next idle thought may come (ms epoch), if known. */
  nextAt: number | null;
  thinkNow: () => void;
  publishReply: (trace: Omit<ReplyTrace, "startedAt"> | null) => void;
  noteActivity: () => void;
  /** How he feels now, if he's said. */
  mood: Mood | null;
}

const ThoughtsContext = createContext<ThoughtsValue | null>(null);

/** Whether he may think on his own, remembered on this device. */
const pauseStore = (() => {
  const listeners = new Set<() => void>();
  return {
    get: () => {
      try {
        return localStorage.getItem(PAUSE_KEY) === "1";
      } catch {
        return false;
      }
    },
    set(p: boolean) {
      try {
        localStorage.setItem(PAUSE_KEY, p ? "1" : "0");
      } catch {
        // Applies for this visit only.
      }
      listeners.forEach((l) => l());
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
})();

export function ThoughtsProvider({ children }: { children: ReactNode }) {
  const { graph, flash } = useMind();
  const [journal, setJournal] = useState<Thought[]>([]);
  const [muse, setMuse] = useState<LiveMuse | null>(null);
  const [reply, setReply] = useState<ReplyTrace | null>(null);
  const paused = useSyncExternalStore(pauseStore.subscribe, pauseStore.get, () => false);
  const [nextAt, setNextAt] = useState<number | null>(null);
  const lastActivity = useRef(Date.now());
  const busy = useRef(false);
  const replyBusy = useRef(false);

  const [mood, setMood] = useState<Mood | null>(null);
  const refreshMood = useCallback(() => {
    api
      .moods()
      .then((m) => setMood(m[0] ?? null))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    api.thoughts().then(setJournal).catch(() => undefined);
    refreshMood();
  }, [refreshMood]);

  const setPaused = pauseStore.set;

  const noteActivity = useCallback(() => {
    lastActivity.current = Date.now();
  }, []);

  const publishReply = useCallback((trace: Omit<ReplyTrace, "startedAt"> | null) => {
    // A reply just finished: his feeling may have shifted.
    if (replyBusy.current && !trace?.streaming) setTimeout(refreshMood, 1500);
    replyBusy.current = Boolean(trace?.streaming);
    if (trace?.streaming) lastActivity.current = Date.now();
    setReply((cur) =>
      trace
        ? {
            ...trace,
            startedAt:
              cur && cur.message.id === trace.message.id
                ? cur.startedAt
                : (trace.message.metadata?.createdAt ?? Date.now()),
          }
        : null,
    );
  }, [refreshMood]);

  const think = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const res = await fetch("/api/thoughts", { method: "POST" });
      if (!res.ok || !res.body) {
        const body = (await res.json().catch(() => ({}))) as { retryAfterMs?: number };
        setNextAt(Date.now() + (body.retryAfterMs ?? CLIENT_GAP_MS));
        return;
      }
      const nodeIds = (res.headers.get("x-thought-nodes") ?? "").split(",").filter(Boolean);
      const linkIds = (res.headers.get("x-thought-links") ?? "").split(",").filter(Boolean);
      // The memories and the exact lines between them he's thinking along.
      const lit = [...nodeIds, ...linkIds];
      setMuse({ text: "", nodeIds, streaming: true, startedAt: Date.now() });
      flash(lit, "thinking");
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let text = "";
      let lastFlash = Date.now();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        text += value;
        setMuse((m) => (m ? { ...m, text } : m));
        // Keep the memories lit for as long as he's thinking about them.
        if (Date.now() - lastFlash > 2000) {
          flash(lit, "thinking");
          lastFlash = Date.now();
        }
      }
      setMuse((m) => (m ? { ...m, text, streaming: false } : m));
      setNextAt(Date.now() + CLIENT_GAP_MS);
      api.thoughts().then(setJournal).catch(() => undefined);
      refreshMood();
    } catch {
      setNextAt(Date.now() + CLIENT_GAP_MS);
      setMuse((m) => (m ? { ...m, streaming: false } : m));
    } finally {
      busy.current = false;
    }
  }, [flash, refreshMood]);

  // While the app is open and quiet, he thinks to himself now and then.
  const hasMemories = graph.nodes.length > 0;
  useEffect(() => {
    if (paused || !hasMemories) return;
    const tick = () => {
      if (document.visibilityState !== "visible" || busy.current || replyBusy.current) return;
      if (Date.now() - lastActivity.current < IDLE_MS) return;
      if (nextAt && Date.now() < nextAt) return;
      void think();
    };
    const t = setInterval(tick, 15_000);
    return () => clearInterval(t);
  }, [paused, hasMemories, nextAt, think]);

  // Thoughts had while the app was closed show up when it's opened again.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      api.thoughts().then(setJournal).catch(() => undefined);
      refreshMood();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refreshMood]);

  const thinkNow = useCallback(() => {
    void think();
  }, [think]);

  const value = useMemo<ThoughtsValue>(
    () => ({ journal, muse, reply, paused, setPaused, nextAt, thinkNow, publishReply, noteActivity, mood }),
    [journal, muse, reply, paused, setPaused, nextAt, thinkNow, publishReply, noteActivity, mood],
  );
  return <ThoughtsContext.Provider value={value}>{children}</ThoughtsContext.Provider>;
}

export function useThoughts() {
  const ctx = useContext(ThoughtsContext);
  if (!ctx) throw new Error("useThoughts must be used inside <ThoughtsProvider>");
  return ctx;
}
