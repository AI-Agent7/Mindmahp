"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { api, type ServerStatus } from "@/lib/client/api";
import type { MindGraph } from "@/lib/mind/types";

export type HighlightReason = "changed" | "recalled" | "thinking";
export interface Highlight {
  at: number;
  reason: HighlightReason;
}

interface MindContextValue {
  graph: MindGraph;
  status: ServerStatus | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  selectedId: string | null;
  select: (id: string | null) => void;
  highlights: Map<string, Highlight>;
  flash: (ids: string[], reason: HighlightReason) => void;
  focusRequest: { id: string; nonce: number } | null;
  focus: (id: string) => void;
}

const MindContext = createContext<MindContextValue | null>(null);

export const HIGHLIGHT_MS = 6000;

export function MindProvider({ children }: { children: ReactNode }) {
  const [graph, setGraph] = useState<MindGraph>({ nodes: [], edges: [] });
  const [status, setStatus] = useState<ServerStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [highlights, setHighlights] = useState<Map<string, Highlight>>(new Map());
  const [focusRequest, setFocusRequest] = useState<{ id: string; nonce: number } | null>(null);
  const inflight = useRef<Promise<void> | null>(null);

  const refresh = useCallback(() => {
    // Coalesce bursts of refreshes (several tool results in one turn).
    if (inflight.current) return inflight.current;
    const run = api
      .graph()
      .then((g) => {
        setGraph(g);
        setError(null);
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => {
        setLoading(false);
        inflight.current = null;
      });
    inflight.current = run;
    return run;
  }, []);

  useEffect(() => {
    refresh();
    api.status().then(setStatus).catch(() => undefined);
  }, [refresh]);

  // Drop highlights once they've faded out.
  useEffect(() => {
    if (highlights.size === 0) return;
    const t = setTimeout(() => {
      const now = Date.now();
      setHighlights((prev) => {
        const next = new Map([...prev].filter(([, h]) => now - h.at < HIGHLIGHT_MS));
        return next.size === prev.size ? prev : next;
      });
    }, 1000);
    return () => clearTimeout(t);
  }, [highlights]);

  const flash = useCallback((ids: string[], reason: HighlightReason) => {
    if (ids.length === 0) return;
    setHighlights((prev) => {
      const next = new Map(prev);
      const at = Date.now();
      for (const id of ids) {
        // "changed" outranks "recalled" for the same node.
        if (reason !== "changed" && next.get(id)?.reason === "changed") continue;
        next.set(id, { at, reason });
      }
      return next;
    });
  }, []);

  const focus = useCallback((id: string) => {
    setSelectedId(id);
    setFocusRequest({ id, nonce: Date.now() });
  }, []);

  const value = useMemo<MindContextValue>(
    () => ({
      graph,
      status,
      loading,
      error,
      refresh,
      selectedId,
      select: setSelectedId,
      highlights,
      flash,
      focusRequest,
      focus,
    }),
    [graph, status, loading, error, refresh, selectedId, highlights, flash, focusRequest, focus],
  );

  return <MindContext.Provider value={value}>{children}</MindContext.Provider>;
}

export function useMind() {
  const ctx = useContext(MindContext);
  if (!ctx) throw new Error("useMind must be used inside <MindProvider>");
  return ctx;
}
