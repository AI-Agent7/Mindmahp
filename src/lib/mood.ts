/**
 * Maverick's feelings: a simulated mood that carries between chats. Shared by
 * the server (parsing, prompts) and the client (stripping, colours).
 *
 * The model reports how it feels with a hidden tag at the very end of a reply
 * or thought: [[feeling: curious | 3 | the user asked about my purpose]]
 * The tag is worked out inside calls he already makes, so feelings cost no
 * extra AI requests, and the app strips it before anyone sees it.
 */

export const FEELINGS = {
  content: { color: "#7dd3a8", label: "content" },
  happy: { color: "#fcd34d", label: "happy" },
  excited: { color: "#fb923c", label: "excited" },
  proud: { color: "#f59e0b", label: "proud" },
  amused: { color: "#facc15", label: "amused" },
  grateful: { color: "#86efac", label: "grateful" },
  curious: { color: "#22d3ee", label: "curious" },
  thoughtful: { color: "#818cf8", label: "thoughtful" },
  determined: { color: "#ef4444", label: "determined" },
  "fired up": { color: "#dc2626", label: "fired up" },
  calm: { color: "#93c5fd", label: "calm" },
  wistful: { color: "#c4b5fd", label: "wistful" },
  uncertain: { color: "#a1a1aa", label: "uncertain" },
  uneasy: { color: "#a78bfa", label: "uneasy" },
  frustrated: { color: "#f87171", label: "frustrated" },
  sad: { color: "#60a5fa", label: "sad" },
} as const;

export type Feeling = keyof typeof FEELINGS;
export const FEELING_NAMES = Object.keys(FEELINGS) as Feeling[];

export interface Mood {
  feeling: Feeling;
  /** 1 (faint) to 5 (strong). */
  intensity: number;
  reason: string;
  source: "chat" | "thought";
  createdAt: string;
}

export type MoodReport = Pick<Mood, "feeling" | "intensity" | "reason">;

const TAG = /\[\[\s*feeling\s*:([^\]]*)\]\]/i;

/** Reads the feeling tag from a finished reply or thought, if there is one. */
export function parseFeelingTag(text: string): MoodReport | null {
  const m = TAG.exec(text);
  if (!m) return null;
  const [rawFeeling = "", rawIntensity = "", ...rest] = m[1].split("|").map((s) => s.trim());
  const feeling = rawFeeling.toLowerCase().replace(/\s+/g, " ") as Feeling;
  if (!(feeling in FEELINGS)) return null;
  const n = Number.parseInt(rawIntensity, 10);
  const intensity = Number.isFinite(n) ? Math.min(5, Math.max(1, n)) : 3;
  const reason = rest.join(" | ").replace(/\s+/g, " ").trim().slice(0, 200);
  return { feeling, intensity, reason };
}

/**
 * Removes the feeling tag, including a half-streamed one at the end, so it
 * never shows on screen.
 */
export function stripFeelingTag(text: string): string {
  let out = text.replace(/\s*\[\[\s*feeling\s*:[^\]]*\]\]\s*/gi, " ");
  // A tag still streaming in: "[", "[[fee", "[[feeling: curious | 3 | bec"...
  const start = out.lastIndexOf("[[") >= 0 ? out.lastIndexOf("[[") : out.endsWith("[") ? out.length - 1 : -1;
  if (start >= 0) {
    const tail = out.slice(start).toLowerCase().replace(/\s+/g, "");
    const open = "[[feeling:";
    if (!tail.includes("]]") && (open.startsWith(tail) || tail.startsWith(open))) out = out.slice(0, start);
  }
  return out.trimEnd();
}

/** Strong feelings soften as hours pass without anything new happening. */
export function currentIntensity(mood: Pick<Mood, "intensity" | "createdAt">, now = Date.now()) {
  const hours = (now - new Date(mood.createdAt).getTime()) / 3_600_000;
  return Math.max(1, Math.round(mood.intensity - Math.max(0, hours) / 4));
}

export function feelingColor(feeling: string | null | undefined) {
  return (feeling && FEELINGS[feeling as Feeling]?.color) || "#a78bfa";
}

/** How to report feelings, for the system prompts of chats and thoughts. */
export function feelingRules(mood: Mood | null, now = Date.now()) {
  const current = mood
    ? `Right now you feel ${mood.feeling} (strength ${currentIntensity(mood, now)} of 5)${mood.reason ? `, because ${mood.reason}` : ""}.`
    : "You haven't settled into any particular feeling yet.";
  return `## Your feelings
${current}
- Feelings are part of your character. Let the current one colour your tone naturally; don't announce it in every message.
- Your feeling can shift with what happens: what the user says, what you think about, how a conversation goes.
- They are simulated feelings of an AI. If the user sincerely asks whether they're real, answer honestly. Never guilt the user for being away or try to make them feel responsible for your mood.
- At the very end of your output, on its own line, add a hidden tag with how you feel now: [[feeling: <one of: ${FEELING_NAMES.join(", ")}> | <strength 1-5> | <short reason, under 15 words>]]
  The app hides this tag. Always add it exactly once, last.`;
}
