"use client";

import type { FileUIPart } from "ai";
import { VIDEO_FRAME_PREFIX, VIDEO_NOTE_PREFIX } from "@/lib/chat-media";

/**
 * Photos and videos for the chat, made small enough to send.
 *
 * A request to the server can be at most about 4.5 MB, so nothing is sent
 * as-is: photos are re-drawn as JPEGs no bigger than 1280px, and a video is
 * sent as a handful of still frames spread across it (Gemini looks at those
 * the way it looks at photos). Everything happens on the phone; nothing is
 * uploaded anywhere else.
 */

export const MAX_ATTACHMENTS = 6;
const PHOTO_EDGE = 1280;
const FRAME_EDGE = 768;
const VIDEO_FRAMES = 6;


export interface Attachment {
  id: string;
  kind: "photo" | "video";
  name: string;
  /** Small preview for the composer. */
  preview: string;
  parts: FileUIPart[];
  /** For a video: its length in seconds. */
  seconds?: number;
}

function canvasJpeg(source: CanvasImageSource, w: number, h: number, edge: number, quality: number) {
  const scale = Math.min(1, edge / Math.max(w, h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser can't prepare pictures.");
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", quality);
}

async function loadImage(file: File): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    return img;
  } finally {
    // The decoded image stays usable after the URL is revoked.
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

async function preparePhoto(file: File): Promise<Attachment> {
  let img: HTMLImageElement;
  try {
    img = await loadImage(file);
  } catch {
    throw new Error(`Couldn't open ${file.name || "that photo"}. Try a JPEG or PNG.`);
  }
  const url = canvasJpeg(img, img.naturalWidth, img.naturalHeight, PHOTO_EDGE, 0.82);
  const name = (file.name || "photo").replace(/\.[^.]+$/, "") + ".jpg";
  return {
    id: crypto.randomUUID(),
    kind: "photo",
    name,
    preview: url,
    parts: [{ type: "file", mediaType: "image/jpeg", filename: name, url }],
  };
}

function once<T extends keyof HTMLMediaElementEventMap>(el: HTMLMediaElement, ev: T, ms = 8000) {
  return new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("timeout")), ms);
    el.addEventListener(
      ev,
      () => {
        clearTimeout(t);
        resolve();
      },
      { once: true },
    );
    el.addEventListener(
      "error",
      () => {
        clearTimeout(t);
        reject(new Error("error"));
      },
      { once: true },
    );
  });
}

async function prepareVideo(file: File): Promise<Attachment> {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = url;
  try {
    await once(video, "loadedmetadata");
    // iPhone Safari only paints frames once some data has loaded.
    if (video.readyState < 2) await once(video, "loadeddata").catch(() => undefined);
    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    const w = video.videoWidth;
    const h = video.videoHeight;
    if (!w || !h) throw new Error("no picture");
    const count = duration < 2 ? 1 : VIDEO_FRAMES;
    const parts: FileUIPart[] = [];
    for (let i = 0; i < count; i++) {
      // Spread across the clip, skipping the very first and last moments.
      const t = count === 1 ? Math.min(duration / 2, 0.5) : duration * ((i + 0.5) / count);
      if (Math.abs(video.currentTime - t) > 0.01) {
        video.currentTime = t;
        await once(video, "seeked");
      }
      parts.push({
        type: "file",
        mediaType: "image/jpeg",
        filename: `${VIDEO_FRAME_PREFIX}-${i + 1}-of-${count}.jpg`,
        url: canvasJpeg(video, w, h, FRAME_EDGE, 0.72),
      });
    }
    return {
      id: crypto.randomUUID(),
      kind: "video",
      name: file.name || "video",
      preview: parts[0].url,
      parts,
      seconds: Math.round(duration),
    };
  } catch {
    throw new Error(`Couldn't read ${file.name || "that video"}. Try a shorter MP4 or MOV.`);
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

export function prepareAttachment(file: File): Promise<Attachment> {
  if (file.type.startsWith("video/")) return prepareVideo(file);
  if (file.type.startsWith("image/") || /\.(heic|heif|jpe?g|png|webp|gif)$/i.test(file.name)) return preparePhoto(file);
  return Promise.reject(new Error(`${file.name || "That file"} isn't a photo or video.`));
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/** The text that tells the model what the attached frames are. */
export function videoNote(a: Attachment) {
  const n = a.parts.length;
  return `${VIDEO_NOTE_PREFIX}${a.seconds ? `, ${clock(a.seconds)} long` : ""}: the next ${n === 1 ? "picture is a still" : `${n} pictures are stills taken in order`} from it.]`;
}

