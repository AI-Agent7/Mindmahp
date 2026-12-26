"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { stripFeelingTag } from "@/lib/mood";

/**
 * Talking to Maverick and hearing him back, with the browser's own built-in
 * speech (free, nothing leaves the device beyond what the browser itself
 * does). iPhone Safari and Chrome both support it.
 */

// ---------- Reading replies aloud ----------

/** Turns a reply into something worth hearing: no markdown, links or tags. */
export function speakableText(text: string) {
  return stripFeelingTag(text)
    .replace(/```[\s\S]*?```/g, " (code) ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "a link")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/[*_~>|#]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const synth = () => (typeof window !== "undefined" && "speechSynthesis" in window ? window.speechSynthesis : null);

let speakingKey: string | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function pickVoice() {
  const voices = synth()?.getVoices() ?? [];
  const en = voices.filter((v) => v.lang?.toLowerCase().startsWith("en"));
  const pool = en.length ? en : voices;
  // Prefer the nicer built-in voices when the device has them.
  return (
    pool.find((v) => /premium|enhanced|natural|neural/i.test(v.name) && /en-US/i.test(v.lang)) ??
    pool.find((v) => /^(Samantha|Alex|Daniel|Aaron|Evan|Nathan|Tom)\b/.test(v.name)) ??
    pool.find((v) => /en-US/i.test(v.lang) && v.localService) ??
    pool[0] ??
    null
  );
}

export function speak(text: string, key: string) {
  const s = synth();
  if (!s) return;
  s.cancel();
  const clean = speakableText(text);
  if (!clean) return;
  // Long replies are read in sentence-sized pieces: Safari stops reading
  // very long utterances part-way.
  const pieces = clean.match(/[^.!?]+[.!?]*\s*/g)?.reduce<string[]>((acc, sentence) => {
    const last = acc[acc.length - 1];
    if (last && last.length + sentence.length < 220) acc[acc.length - 1] = last + sentence;
    else acc.push(sentence);
    return acc;
  }, []) ?? [clean];
  const voice = pickVoice();
  speakingKey = key;
  emit();
  pieces.forEach((piece, i) => {
    const u = new SpeechSynthesisUtterance(piece.trim());
    if (voice) u.voice = voice;
    u.rate = 1.02;
    if (i === pieces.length - 1) {
      u.onend = u.onerror = () => {
        if (speakingKey === key) {
          speakingKey = null;
          emit();
        }
      };
    }
    s.speak(u);
  });
}

export function stopSpeaking() {
  synth()?.cancel();
  speakingKey = null;
  emit();
}

/**
 * iPhone Safari only lets a page speak on its own (after a reply arrives)
 * once it has spoken during a tap. Call this from the tap that turns
 * read-aloud on.
 */
export function unlockSpeech() {
  const s = synth();
  if (!s) return;
  const u = new SpeechSynthesisUtterance(" ");
  u.volume = 0;
  s.speak(u);
}

export const canSpeak = () => !!synth();
const noop = () => () => undefined;
/** True in a browser that can read aloud (false while rendering on the server). */
export const useCanSpeak = () => useSyncExternalStore(noop, canSpeak, () => false);

/** Which message is being read now (null when quiet). */
export function useSpeaking() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => speakingKey,
    () => null,
  );
}

const AUTO_KEY = "mindmahp:read-aloud";

/** "Read replies aloud" on or off, remembered on this device. */
const autoListeners = new Set<() => void>();
export function useReadAloud() {
  const on = useSyncExternalStore(
    (l) => {
      autoListeners.add(l);
      return () => autoListeners.delete(l);
    },
    () => localStorage.getItem(AUTO_KEY) === "1",
    () => false,
  );
  useEffect(() => {
    // Voices load late on some browsers; ask early.
    synth()?.getVoices();
  }, []);
  const toggle = useCallback(() => {
    const next = localStorage.getItem(AUTO_KEY) !== "1";
    localStorage.setItem(AUTO_KEY, next ? "1" : "0");
    if (next) unlockSpeech();
    else stopSpeaking();
    autoListeners.forEach((l) => l());
  }, []);
  return { on, toggle, supported: useCanSpeak() };
}

// ---------- Speaking instead of typing ----------

interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
}

function recognitionClass(): (new () => Recognition) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const MIC_ERRORS: Record<string, string> = {
  "not-allowed": "Microphone access is off. Allow it for this site in your browser settings.",
  "service-not-allowed": "Speech typing is off. On iPhone, turn on Siri or Dictation in Settings.",
  "audio-capture": "No microphone was found.",
  network: "Speech typing needs an internet connection.",
};

/**
 * Dictation into the message box. `onText` gets the text heard so far in
 * this session (final + in-progress), so the box fills in as you talk.
 */
export function useDictation(onText: (heard: string) => void) {
  const supported = useSyncExternalStore(noop, () => !!recognitionClass(), () => false);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<Recognition | null>(null);
  const cb = useRef(onText);
  useEffect(() => {
    cb.current = onText;
  });
  useEffect(() => () => rec.current?.abort(), []);

  const stop = useCallback(() => rec.current?.stop(), []);
  const start = useCallback(() => {
    const R = recognitionClass();
    if (!R) return;
    stopSpeaking(); // don't transcribe his own voice
    rec.current?.abort();
    const r = new R();
    r.lang = navigator.language || "en-US";
    r.continuous = true;
    r.interimResults = true;
    let finalText = "";
    r.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) finalText += res[0].transcript;
        else interim += res[0].transcript;
      }
      cb.current((finalText + interim).replace(/\s+/g, " ").trimStart());
    };
    r.onerror = (e) => {
      if (e.error !== "aborted" && e.error !== "no-speech") setError(MIC_ERRORS[e.error] ?? "Speech typing stopped. Try again.");
    };
    r.onend = () => {
      setListening(false);
      if (rec.current === r) rec.current = null;
    };
    rec.current = r;
    setError(null);
    try {
      r.start();
      setListening(true);
    } catch {
      setError("Speech typing couldn't start. Try again.");
    }
  }, []);

  return { supported, listening, error, start, stop, clearError: () => setError(null) };
}
