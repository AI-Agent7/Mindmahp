"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { useMind } from "./mind-provider";
import { api, type ServerStatus } from "@/lib/client/api";
import type { Settings } from "@/lib/mind/types";

const GEMINI_PRESETS = [
  { id: "google/gemini-3.5-flash-lite", name: "Gemini 3.5 Flash-Lite", note: "Free, most messages per day (default)" },
  { id: "google/gemini-3.1-flash-lite", name: "Gemini 3.1 Flash-Lite", note: "Free backup" },
  { id: "google/gemini-3.8-flash", name: "Gemini 3.8 Flash", note: "Free, smarter, few messages per day" },
];

export const MODEL_PRESETS = [
  { id: "anthropic/claude-sonnet-5.5", name: "Claude Sonnet 5.5", note: "Balanced (default)" },
  { id: "anthropic/claude-opus-5.5", name: "Claude Opus 5.5", note: "Deeper reasoning" },
  { id: "anthropic/claude-fable-5.2", name: "Claude Fable 5.2", note: "Most capable, priciest" },
  { id: "anthropic/claude-haiku-5.5", name: "Claude Haiku 5.5", note: "Fastest, cheapest" },
];

interface Props {
  open: boolean;
  settings: Settings;
  status: ServerStatus | null;
  onClose: () => void;
  onSaved: (s: Settings) => void;
}

/** Mounts a fresh form each time it opens, so the draft starts from `settings`. */
export function SettingsDialog(props: Props) {
  if (!props.open) return null;
  return <SettingsForm {...props} />;
}

function SettingsForm({ settings, status, onClose, onSaved }: Props) {
  const gemini = status?.provider === "google";
  const presets = gemini ? GEMINI_PRESETS : MODEL_PRESETS;
  // With a Google key, non-Gemini models fall back to the default Gemini model.
  const initialModel =
    gemini && !settings.model.startsWith("google/") ? GEMINI_PRESETS[0].id : settings.model;
  const [draft, setDraft] = useState({ ...settings, model: initialModel });
  const [custom, setCustom] = useState(!presets.some((m) => m.id === initialModel));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const firstField = useRef<HTMLInputElement>(null);

  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  useEffect(() => {
    const t = setTimeout(() => firstField.current?.focus(), 30);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && closeRef.current();
    window.addEventListener("keydown", onKey);
    return () => {
      clearTimeout(t);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const saved = await api.saveSettings(draft);
      onSaved(saved);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const field =
    "w-full rounded-lg border border-white/10 bg-ink-900/80 px-3 text-sm text-ink-100 placeholder:text-ink-500 focus:border-glow-violet/50 focus:outline-none";

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4 backdrop-blur-sm animate-fade-in" onMouseDown={onClose}>
      <form
        onSubmit={save}
        onMouseDown={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        className="panel flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl shadow-2xl shadow-black/60"
      >
        <header className="flex items-center justify-between border-b border-white/5 px-5 py-4">
          <div>
            <h2 id="settings-title" className="skin-display text-base font-semibold text-white">Customize your bot</h2>
            <p className="text-xs text-ink-400">Personality, model and memory behaviour.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close settings" className="grid size-8 place-items-center rounded-lg text-ink-300 hover:bg-white/5 hover:text-white">
            <X className="size-4" />
          </button>
        </header>

        <div className="scroll-thin flex-1 space-y-5 overflow-y-auto px-5 py-5">
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-ink-200">Name</span>
            <input
              ref={firstField}
              value={draft.botName}
              maxLength={40}
              onChange={(e) => setDraft({ ...draft, botName: e.target.value })}
              className={`${field} h-9`}
            />
          </label>

          <fieldset>
            <legend className="mb-1.5 block text-xs font-medium text-ink-200">Model</legend>
            <div className="grid gap-1.5">
              {presets.map((m) => (
                <label
                  key={m.id}
                  className={`flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 transition ${
                    !custom && draft.model === m.id ? "border-glow-violet/50 bg-glow-violet/10" : "border-white/5 hover:bg-white/[0.03]"
                  }`}
                >
                  <input
                    type="radio"
                    name="model"
                    className="accent-[#8b7cff]"
                    checked={!custom && draft.model === m.id}
                    onChange={() => {
                      setCustom(false);
                      setDraft({ ...draft, model: m.id });
                    }}
                  />
                  <span className="flex-1 text-sm text-white">{m.name}</span>
                  <span className="text-[11px] text-ink-400">{m.note}</span>
                </label>
              ))}
              <label className={`flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 ${custom ? "border-glow-violet/50 bg-glow-violet/10" : "border-white/5 hover:bg-white/[0.03]"}`}>
                <input type="radio" name="model" className="accent-[#8b7cff]" checked={custom} onChange={() => setCustom(true)} />
                <span className="text-sm text-white">Other</span>
                {custom && (
                  <input
                    value={draft.model}
                    onChange={(e) => setDraft({ ...draft, model: e.target.value.trim() })}
                    placeholder={gemini ? "google/gemini-..." : "provider/model, e.g. openai/gpt-5"}
                    className={`${field} h-8 flex-1 font-mono text-xs`}
                  />
                )}
              </label>
            </div>
            <p className="mt-1.5 text-[11px] text-ink-500">
              {gemini
                ? "Running on your free Google Gemini key. If one model's daily limit runs out, the backup answers."
                : "Any model id from the Vercel AI Gateway catalog works."}
            </p>
          </fieldset>

          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-ink-200">Custom instructions</span>
            <textarea
              value={draft.instructions}
              onChange={(e) => setDraft({ ...draft, instructions: e.target.value })}
              rows={6}
              maxLength={8000}
              placeholder={"How should the bot behave? e.g.\n• Talk like a calm, witty mentor\n• Always answer code questions in TypeScript\n• Keep replies under 150 words unless I ask for more"}
              className={`${field} resize-y py-2 leading-relaxed`}
            />
          </label>

          <label className="flex cursor-pointer items-start gap-3">
            <input
              type="checkbox"
              checked={draft.autoMemory}
              onChange={(e) => setDraft({ ...draft, autoMemory: e.target.checked })}
              className="mt-0.5 size-4 accent-[#8b7cff]"
            />
            <span>
              <span className="block text-sm text-white">Learn automatically</span>
              <span className="block text-xs text-ink-400">
                The bot saves durable facts to its mindmap on its own. Turn off to only save when you ask.
              </span>
            </span>
          </label>

          {status && (
            <div className="rounded-lg bg-white/[0.03] px-3 py-2.5 text-[11px] leading-relaxed text-ink-400">
              <p>
                Storage: <span className="text-ink-200">{status.storage === "supabase" ? "Supabase (Postgres + pgvector)" : "local file (.data/mind.json)"}</span>
              </p>
              <p>
                Model access: <span className="text-ink-200">{status.demo ? "demo mode (no AI Gateway key)" : "Vercel AI Gateway"}</span>
              </p>
              <p>
                Web search: <span className="text-ink-200">{status.webSearch ? "on (Tavily)" : "off"}</span>
              </p>
            </div>
          )}
          <ClearMemories />

          {error && <p className="rounded-md bg-rose-500/10 px-3 py-2 text-xs text-rose-300">{error}</p>}
        </div>

        <footer className="flex justify-end gap-2 border-t border-white/5 px-5 py-3.5">
          <button type="button" onClick={onClose} className="h-9 rounded-lg px-4 text-sm text-ink-300 hover:bg-white/5">
            Cancel
          </button>
          <button type="submit" disabled={saving} className="h-9 rounded-lg bg-glow-violet px-4 text-sm font-semibold text-ink-950 hover:brightness-110 disabled:opacity-60">
            {saving ? "Saving…" : "Save"}
          </button>
        </footer>
      </form>
    </div>
  );
}

/**
 * Clears the mind map: every memory and connection. A private copy is kept
 * on the server first; thoughts, journal, moods, chats and these settings
 * stay. Two taps, so it can't happen by accident.
 */
function ClearMemories() {
  const { graph, refresh } = useMind();
  const [step, setStep] = useState<"idle" | "confirm" | "working" | "done">("idle");
  const [error, setError] = useState<string | null>(null);
  const [cleared, setCleared] = useState<{ memories: number; links: number } | null>(null);
  const memories = graph.nodes.length;
  const links = graph.edges.length;

  async function clear() {
    setStep("working");
    setError(null);
    try {
      const r = await api.resetMemories();
      setCleared(r);
      setStep("done");
      await refresh();
    } catch (err) {
      setError((err as Error).message);
      setStep("confirm");
    }
  }

  const plural = (n: number, w: string) =>
    `${n.toLocaleString("en-US")} ${n === 1 ? w : w === "memory" ? "memories" : `${w}s`}`;

  return (
    <section className="rounded-lg border border-rose-400/15 bg-rose-500/[0.04] px-3.5 py-3">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <span className="block text-sm text-white">Clear memories</span>
          <span className="block text-xs leading-relaxed text-ink-400">
            {step === "done" && cleared
              ? `Cleared ${plural(cleared.memories, "memory")} and ${plural(cleared.links, "link")}. The map starts fresh.`
              : "Empties the mind map so it grows again from new chats. His thoughts, journal, moods, chats and personality stay. A private copy is kept."}
          </span>
        </div>
        {step === "idle" && (
          <button
            type="button"
            onClick={(e) => {
              setStep("confirm");
              const box = e.currentTarget.closest("section");
              setTimeout(() => box?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 50);
            }}
            disabled={memories === 0 && links === 0}
            className="h-8 shrink-0 rounded-lg border border-rose-400/30 px-3 text-xs font-medium text-rose-200 hover:bg-rose-500/10 disabled:opacity-40"
          >
            {memories === 0 && links === 0 ? "Already empty" : "Clear"}
          </button>
        )}
      </div>
      {(step === "confirm" || step === "working") && (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-rose-400/10 pt-3">
          <span className="w-full text-xs text-rose-100">
            Clear {plural(memories, "memory")} and {plural(links, "link")}?
          </span>
          <button
            type="button"
            onClick={() => setStep("idle")}
            disabled={step === "working"}
            className="ml-auto h-8 rounded-lg px-3 text-xs text-ink-300 hover:bg-white/5"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={clear}
            disabled={step === "working"}
            className="h-8 rounded-lg bg-rose-500 px-3 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-60"
          >
            {step === "working" ? "Clearing…" : "Yes, clear them"}
          </button>
        </div>
      )}
      {error && <p className="mt-2 text-xs text-rose-300">{error}</p>}
    </section>
  );
}
