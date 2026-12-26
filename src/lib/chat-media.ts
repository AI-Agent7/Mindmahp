import type { UIMessage } from "ai";

/** Marks the frames of one video, so the chat can show them as one strip. */
export const VIDEO_FRAME_PREFIX = "video-frame";
/** The note that tells the model the frames come from a video. */
export const VIDEO_NOTE_PREFIX = "[Video clip";

/** Marks a photo left out of an older message to keep requests small. */
export const STRIPPED_KEY = "mindmahp";

/**
 * Older messages keep their words but not their pictures when sent back to
 * the server (it restores them from the saved chat before saving), so a long
 * chat full of photos never runs past the request size limit.
 */
export function slimForRequest<M extends UIMessage>(messages: M[]): M[] {
  const lastUser = messages.findLastIndex((m) => m.role === "user");
  return messages.map((m, i) => {
    if (i === lastUser || !m.parts.some((p) => p.type === "file")) return m;
    let photos = 0;
    const parts = m.parts.filter((p) => {
      if (p.type !== "file") return true;
      photos++;
      return false;
    });
    parts.unshift({
      type: "text",
      text: `(${photos === 1 ? "a picture" : `${photos} pictures`} shared earlier)`,
      providerMetadata: { [STRIPPED_KEY]: { stripped: true } },
    } as M["parts"][number]);
    return { ...m, parts };
  });
}

const isStripped = (p: UIMessage["parts"][number]) =>
  p.type === "text" && !!(p.providerMetadata as Record<string, unknown> | undefined)?.[STRIPPED_KEY];

/**
 * Puts back the pictures that slimForRequest left out, from the saved copy
 * of the chat, so saving never loses a photo.
 */
export function restoreStripped<M extends UIMessage>(messages: M[], saved: readonly UIMessage[] | undefined): M[] {
  if (!saved?.length || !messages.some((m) => m.parts.some(isStripped))) return messages;
  const byId = new Map(saved.map((m) => [m.id, m]));
  return messages.map((m) => {
    if (!m.parts.some(isStripped)) return m;
    const old = byId.get(m.id);
    return old ? ({ ...m, parts: old.parts } as M) : { ...m, parts: m.parts.filter((p) => !isStripped(p)) };
  });
}
