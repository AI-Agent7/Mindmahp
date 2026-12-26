"use client";

import { useEffect, useRef, useState } from "react";
import { currentIntensity, feelingColor } from "@/lib/mood";
import { useThoughts } from "./thoughts-provider";

const STRENGTH = ["", "a little", "somewhat", "", "very", "deeply"];

/**
 * His name with an orb that takes the colour of how he feels, and the feeling
 * underneath. Tap for why.
 */
export function MoodBadge({ botName }: { botName: string }) {
  const { mood } = useThoughts();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const color = mood ? feelingColor(mood.feeling) : null;
  const strength = mood ? currentIntensity(mood) : 0;

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => mood && setOpen((v) => !v)}
        className="flex items-center gap-2 rounded-lg px-1 py-0.5 text-left"
        aria-label={mood ? `${botName} feels ${mood.feeling}. Show why` : botName}
        aria-expanded={mood ? open : undefined}
      >
        <span
          className="size-5 shrink-0 rounded-full orb transition-[background,box-shadow] duration-700"
          style={
            color
              ? {
                  background: `radial-gradient(circle at 30% 30%, #fff8, ${color} 45%, ${color}99 100%)`,
                  boxShadow: `0 0 ${10 + strength * 4}px ${color}${strength >= 4 ? "cc" : "88"}`,
                }
              : undefined
          }
          aria-hidden
        />
        <span className="flex flex-col leading-none">
          <span className="skin-name text-sm font-semibold tracking-tight text-white">{botName}</span>
          {mood && (
            <span className="mt-0.5 text-[10.5px] font-medium" style={{ color: color ?? undefined }}>
              {mood.feeling}
            </span>
          )}
        </span>
      </button>
      {open && mood && (
        <div
          role="dialog"
          aria-label="How he feels"
          className="absolute left-0 top-full z-50 mt-1.5 w-64 rounded-xl border border-white/10 bg-ink-900/95 p-3 text-[12.5px] leading-snug text-ink-200 shadow-xl backdrop-blur"
        >
          <p className="font-semibold text-white">
            Feeling {STRENGTH[strength] ? `${STRENGTH[strength]} ` : ""}
            <span style={{ color: color ?? undefined }}>{mood.feeling}</span>
          </p>
          {mood.reason && <p className="mt-1 text-ink-300">“{mood.reason}”</p>}
          <p className="mt-2 text-[11px] text-ink-500">
            From {mood.source === "chat" ? "your last chat" : "his own thoughts"}. His feelings are simulated, part of his
            character.
          </p>
        </div>
      )}
    </div>
  );
}
