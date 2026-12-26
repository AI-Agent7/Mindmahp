"use client";

import { memo, useState } from "react";
import ReactMarkdown from "react-markdown";
import { stripFeelingTag } from "@/lib/mood";
import remarkGfm from "remark-gfm";
import { isToolUIPart, getToolName } from "ai";
import {
  AlertTriangle,
  Brain,
  Check,
  ChevronDown,
  Copy,
  Globe,
  Loader2,
  Network,
  RotateCcw,
  Sparkles,
  Trash2,
  Unlink,
  PencilLine,
  Volume2,
  Square,
  Film,
} from "lucide-react";
import type { FileUIPart } from "ai";
import { STRIPPED_KEY, VIDEO_FRAME_PREFIX, VIDEO_NOTE_PREFIX } from "@/lib/chat-media";
import { speak, stopSpeaking, useCanSpeak, useSpeaking } from "@/lib/client/speech";
import type { MindUIMessage } from "@/lib/ai/agent";
import { useMind } from "./mind-provider";

type Part = MindUIMessage["parts"][number];

const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="prose-mind">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noreferrer noopener">
              {children}
            </a>
          ),
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
});

export function NodeChip({ id, label }: { id?: string; label: string }) {
  const { focus, graph } = useMind();
  const exists = id && graph.nodes.some((n) => n.id === id);
  return (
    <button
      type="button"
      disabled={!exists}
      onClick={() => id && focus(id)}
      className="rounded-md bg-white/5 px-1.5 py-0.5 text-[11px] text-ink-200 transition enabled:hover:bg-glow-violet/20 enabled:hover:text-white disabled:cursor-default disabled:opacity-60"
    >
      {label}
    </button>
  );
}

interface ToolView {
  icon: React.ReactNode;
  running: string;
  done: string;
  chips?: Array<{ id?: string; label: string }>;
  details?: React.ReactNode;
}

export function describeTool(name: string, input: Record<string, unknown> | undefined, output: Record<string, unknown> | undefined): ToolView {
  const i = input ?? {};
  const o = output ?? {};
  switch (name) {
    case "recall": {
      const memories = (o.memories as Array<{ id: string; label: string }>) ?? [];
      return {
        icon: <Brain className="size-3.5" />,
        running: `Searching memory for “${String(i.query ?? "")}”`,
        done: memories.length ? `Recalled ${memories.length} ${memories.length === 1 ? "memory" : "memories"}` : `Nothing in memory about “${String(i.query ?? "")}”`,
        chips: memories.map((m) => ({ id: m.id, label: m.label })),
      };
    }
    case "remember": {
      const nodes = (o.nodes as Array<{ id: string; label: string; status: string }>) ?? [];
      const links = (o.links as Array<{ from: string; relation: string; to: string }>) ?? [];
      const created = nodes.filter((n) => n.status === "created").length;
      const updated = nodes.length - created;
      const bits = [
        created && `${created} new`,
        updated && `${updated} updated`,
        links.length && `${links.length} ${links.length === 1 ? "link" : "links"}`,
      ].filter(Boolean);
      return {
        icon: <Sparkles className="size-3.5" />,
        running: "Saving to memory",
        done: `Saved to memory${bits.length ? ` · ${bits.join(", ")}` : ""}`,
        chips: nodes.map((n) => ({ id: n.id, label: n.label })),
        details: links.length ? (
          <ul className="mt-1.5 space-y-0.5 text-[11px] text-ink-300">
            {links.map((l, k) => (
              <li key={k}>
                {l.from} <span className="italic text-ink-400">{l.relation.replace(/_/g, " ")}</span> {l.to}
              </li>
            ))}
          </ul>
        ) : null,
      };
    }
    case "explore": {
      const nodes = (o.nodes as Array<{ id: string; label: string }>) ?? [];
      return {
        icon: <Network className="size-3.5" />,
        running: `Exploring around “${String(i.label ?? "")}”`,
        done: `Explored “${String(i.label ?? "")}” · ${nodes.length} nodes`,
        chips: nodes.slice(0, 12).map((n) => ({ id: n.id, label: n.label })),
      };
    }
    case "updateMemory": {
      const nodes = (o.nodes as Array<{ id: string; label: string }>) ?? [];
      return {
        icon: <PencilLine className="size-3.5" />,
        running: `Updating “${String(i.label ?? "")}”`,
        done: `Updated memory`,
        chips: nodes.map((n) => ({ id: n.id, label: n.label })),
      };
    }
    case "forget":
      return {
        icon: <Trash2 className="size-3.5" />,
        running: `Forgetting “${String(i.label ?? "")}”`,
        done: `Forgot “${String((o.forgotten as { label?: string })?.label ?? i.label ?? "")}”`,
      };
    case "unlink":
      return {
        icon: <Unlink className="size-3.5" />,
        running: `Unlinking ${String(i.from ?? "")} and ${String(i.to ?? "")}`,
        done: `Removed ${Number(o.removed ?? 0)} link(s) between ${String(i.from ?? "")} and ${String(i.to ?? "")}`,
      };
    case "webSearch": {
      const results = (o.results as Array<{ title: string; url: string }>) ?? [];
      return {
        icon: <Globe className="size-3.5" />,
        running: `Searching the web for “${String(i.query ?? "")}”`,
        done: `Searched the web · ${results.length} results`,
        details: results.length ? (
          <ul className="mt-1.5 space-y-0.5 text-[11px]">
            {results.map((r) => (
              <li key={r.url} className="truncate">
                <a href={r.url} target="_blank" rel="noreferrer noopener" className="text-glow-cyan hover:underline">
                  {r.title || r.url}
                </a>
              </li>
            ))}
          </ul>
        ) : null,
      };
    }
    default:
      return { icon: <Sparkles className="size-3.5" />, running: `Running ${name}`, done: `Ran ${name}` };
  }
}

function ToolPart({ part }: { part: Extract<Part, { toolCallId: string }> }) {
  const [open, setOpen] = useState(false);
  const name = getToolName(part);
  const input = (part.input ?? undefined) as Record<string, unknown> | undefined;
  const output = part.state === "output-available" ? (part.output as Record<string, unknown>) : undefined;
  const view = describeTool(name, input, output);
  const running = part.state === "input-streaming" || part.state === "input-available";
  const failed = part.state === "output-error" || Boolean(output?.error);
  const hasMore = Boolean((view.chips && view.chips.length) || view.details || failed);

  return (
    <div className="my-2 animate-fade-in">
      <button
        type="button"
        onClick={() => hasMore && setOpen((v) => !v)}
        aria-expanded={open}
        className={`inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition ${
          failed
            ? "border-rose-500/30 bg-rose-500/10 text-rose-200"
            : "border-glow-violet/25 bg-glow-violet/10 text-ink-100 hover:border-glow-violet/50"
        }`}
      >
        {running ? <Loader2 className="size-3.5 animate-spin" /> : failed ? <AlertTriangle className="size-3.5" /> : view.icon}
        <span className="truncate">{running ? `${view.running}…` : failed ? `${view.done} (problem)` : view.done}</span>
        {hasMore && !running && <ChevronDown className={`size-3 shrink-0 transition ${open ? "rotate-180" : ""}`} />}
      </button>
      {open && !running && (
        <div className="ml-2 mt-1.5 border-l border-white/10 pl-3 animate-fade-in">
          {view.chips && view.chips.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {view.chips.map((c, k) => (
                <NodeChip key={`${c.id}-${k}`} id={c.id} label={c.label} />
              ))}
            </div>
          )}
          {view.details}
          {failed && (
            <p className="mt-1 text-[11px] text-rose-300">
              {part.state === "output-error" ? part.errorText : String(output?.error)}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function RecalledRow({ ids }: { ids: string[] }) {
  const { graph } = useMind();
  const nodes = ids.map((id) => graph.nodes.find((n) => n.id === id)).filter(Boolean);
  if (nodes.length === 0) return null;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1 text-[11px] text-ink-400">
      <Brain className="size-3" aria-hidden />
      <span className="mr-0.5">Used memories:</span>
      {nodes.slice(0, 8).map((n) => (
        <NodeChip key={n!.id} id={n!.id} label={n!.label} />
      ))}
    </div>
  );
}

export const Message = memo(function Message({
  message,
  isLast,
  streaming,
  onRegenerate,
}: {
  message: MindUIMessage;
  isLast: boolean;
  streaming: boolean;
  onRegenerate?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const speaking = useSpeaking() === message.id;
  const canSpeak = useCanSpeak();
  const text = stripFeelingTag(
    message.parts
      .map((p) => (p.type === "text" && !p.text.startsWith(VIDEO_NOTE_PREFIX) && !(p.providerMetadata as Record<string, unknown> | undefined)?.[STRIPPED_KEY] ? p.text : ""))
      .join("\n\n")
      .trim(),
  );

  if (message.role === "user") {
    const files = message.parts.filter((p): p is FileUIPart => p.type === "file");
    return (
      <div className="flex flex-col items-end gap-1.5 animate-fade-in">
        {files.length > 0 && <SentMedia files={files} />}
        {text && (
          <div className="user-bubble max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-gradient-to-br from-glow-violet/25 to-glow-violet/10 px-4 py-2.5 text-[0.95rem] leading-relaxed text-white ring-1 ring-inset ring-glow-violet/25">
            {text}
          </div>
        )}
      </div>
    );
  }

  const isEmpty = message.parts.every((p) => p.type === "step-start" || (p.type === "text" && !stripFeelingTag(p.text)));

  return (
    <div className="group flex gap-3 animate-fade-in">
      <div className="mt-1 size-7 shrink-0 rounded-full orb" aria-hidden />
      <div className="min-w-0 flex-1">
        {message.parts.map((part, k) => {
          if (part.type === "text") {
            // His feeling tag is for the app, not for reading.
            const shown = stripFeelingTag(part.text);
            return shown ? <Markdown key={k} text={shown} /> : null;
          }
          if (part.type === "reasoning" && part.text) {
            return (
              <details key={k} className="my-1.5 text-xs text-ink-400">
                <summary className="cursor-pointer select-none hover:text-ink-200">Thinking</summary>
                <p className="mt-1 whitespace-pre-wrap border-l border-white/10 pl-3">{part.text}</p>
              </details>
            );
          }
          if (isToolUIPart(part)) return <ToolPart key={part.toolCallId} part={part} />;
          return null;
        })}
        {isEmpty && streaming && (
          <div className="flex h-7 items-center gap-1" aria-label="Thinking">
            {[0, 1, 2].map((i) => (
              <span key={i} className="size-1.5 rounded-full bg-ink-300 animate-pulse-soft" style={{ animationDelay: `${i * 180}ms` }} />
            ))}
          </div>
        )}
        {message.metadata?.recalled && !streaming && <RecalledRow ids={message.metadata.recalled} />}
        {!streaming && text && (
          <div className="mt-1.5 flex gap-0.5 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100">
            {canSpeak && (
              <button
                type="button"
                aria-label={speaking ? "Stop reading" : "Read aloud"}
                title={speaking ? "Stop" : "Read aloud"}
                onClick={() => (speaking ? stopSpeaking() : speak(text, message.id))}
                className={`grid size-7 place-items-center rounded-md hover:bg-white/5 hover:text-white ${speaking ? "text-glow-cyan" : "text-ink-400"}`}
              >
                {speaking ? <Square className="size-3 fill-current" /> : <Volume2 className="size-3.5" />}
              </button>
            )}
            <button
              type="button"
              aria-label="Copy message"
              title="Copy"
              onClick={() => {
                navigator.clipboard.writeText(text);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
              className="grid size-7 place-items-center rounded-md text-ink-400 hover:bg-white/5 hover:text-white"
            >
              {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
            </button>
            {isLast && onRegenerate && (
              <button
                type="button"
                aria-label="Regenerate response"
                title="Regenerate"
                onClick={onRegenerate}
                className="grid size-7 place-items-center rounded-md text-ink-400 hover:bg-white/5 hover:text-white"
              >
                <RotateCcw className="size-3.5" />
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
});

/** Photos, and videos as a strip of their stills, in a sent message. */
function SentMedia({ files }: { files: FileUIPart[] }) {
  const groups: { video: boolean; files: FileUIPart[] }[] = [];
  for (const f of files) {
    const frame = f.filename?.startsWith(VIDEO_FRAME_PREFIX) ?? false;
    const last = groups[groups.length - 1];
    // A video's frames are numbered from 1; a "-1-of-" starts a new video.
    if (frame && last?.video && !f.filename?.startsWith(`${VIDEO_FRAME_PREFIX}-1-of-`)) last.files.push(f);
    else groups.push({ video: frame, files: [f] });
  }
  return (
    <div className="flex max-w-[85%] flex-wrap justify-end gap-1.5">
      {groups.map((g, i) =>
        g.video ? (
          <div key={i} className="relative flex h-20 overflow-hidden rounded-xl ring-1 ring-white/10">
            {g.files.map((f, k) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={k} src={f.url} alt={k === 0 ? "Video" : ""} className="h-full w-14 object-cover" />
            ))}
            <span className="absolute bottom-1 left-1 flex items-center gap-1 rounded bg-black/70 px-1.5 py-0.5 text-[10px] text-white">
              <Film className="size-3" /> Video
            </span>
          </div>
        ) : (
          g.files.map((f, k) => (
            <a key={`${i}-${k}`} href={f.url} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-xl ring-1 ring-white/10">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={f.url} alt={f.filename ?? "Photo"} className="max-h-56 max-w-[240px] object-cover" />
            </a>
          ))
        ),
      )}
    </div>
  );
}
