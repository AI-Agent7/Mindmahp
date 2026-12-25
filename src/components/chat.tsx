"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, getToolName, isToolUIPart } from "ai";
import { ArrowUp, Square, AlertTriangle, ArrowDown } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { MindUIMessage } from "@/lib/ai/agent";
import { Message } from "./message";
import { useMind } from "./mind-provider";
import { useThoughts } from "./thoughts-provider";

const WRITE_TOOLS = new Set(["remember", "updateMemory", "forget", "unlink"]);
const READ_TOOLS = new Set(["recall", "explore"]);

const SUGGESTIONS = [
  { title: "Introduce yourself", prompt: "Hi! My name is Sam and I'm building a chat bot called Mindmahp with my own mindmap memory." },
  { title: "Teach it your taste", prompt: "I love sci-fi novels, dark roast coffee and long bike rides. I can't stand meetings without an agenda." },
  { title: "Plan a project", prompt: "Help me plan the next features for my project. What do you already know about it?" },
  { title: "Ask what it knows", prompt: "What do you remember about me so far?" },
];

function collectIds(output: unknown): string[] {
  if (!output || typeof output !== "object") return [];
  const o = output as Record<string, unknown>;
  const ids: string[] = [];
  // Memories and the stored links (lines) a tool used or wrote.
  for (const key of ["nodes", "memories", "links"]) {
    const arr = o[key];
    if (Array.isArray(arr)) for (const x of arr) if (x && typeof x.id === "string") ids.push(x.id);
  }
  return ids;
}

export function Chat({
  conversationId,
  initialMessages,
  botName,
  onActivity,
}: {
  conversationId: string;
  initialMessages: MindUIMessage[];
  botName: string;
  onActivity: () => void;
}) {
  const { refresh, flash } = useMind();
  const { publishReply, noteActivity } = useThoughts();
  const [input, setInput] = useState("");
  const transport = useMemo(() => new DefaultChatTransport<MindUIMessage>({ api: "/api/chat" }), []);

  const { messages, sendMessage, status, stop, error, regenerate, clearError } = useChat<MindUIMessage>({
    id: conversationId,
    messages: initialMessages,
    transport,
    throttle: 40,
    onFinish: () => {
      refresh();
      onActivity();
    },
  });

  const busy = status === "submitted" || status === "streaming";

  // React to tool results as they stream in: refresh the map and light up nodes.
  const seen = useRef(new Set<string>());
  const seenMeta = useRef(new Set<string>());
  const turnUsed = useRef(new Set<string>());
  useEffect(() => {
    // Everything already in history counts as seen.
    for (const m of initialMessages) {
      seenMeta.current.add(m.id);
      for (const p of m.parts) if (isToolUIPart(p)) seen.current.add(p.toolCallId);
    }
  }, [initialMessages]);

  useEffect(() => {
    const changed: string[] = [];
    const recalled: string[] = [];
    let needsRefresh = false;
    for (const m of messages) {
      if (m.role !== "assistant") continue;
      if (m.metadata?.recalled && !seenMeta.current.has(m.id)) {
        seenMeta.current.add(m.id);
        recalled.push(...m.metadata.recalled, ...(m.metadata.recalledLinks ?? []));
      }
      for (const p of m.parts) {
        if (!isToolUIPart(p) || p.state !== "output-available" || seen.current.has(p.toolCallId)) continue;
        seen.current.add(p.toolCallId);
        const name = getToolName(p);
        if (WRITE_TOOLS.has(name)) {
          needsRefresh = true;
          changed.push(...collectIds(p.output));
        } else if (READ_TOOLS.has(name)) {
          recalled.push(...collectIds(p.output));
        }
      }
    }
    if (recalled.length) {
      flash(recalled, "recalled");
      for (const id of recalled) turnUsed.current.add(id);
    }
    if (needsRefresh) refresh().then(() => flash(changed, "changed"));
  }, [messages, refresh, flash]);

  // Everything used for the reply in progress stays lit until he's done,
  // then fades out.
  useEffect(() => {
    if (!busy) return;
    const used = turnUsed.current;
    const t = setInterval(() => {
      if (used.size) flash([...used], "recalled");
    }, 2000);
    return () => {
      clearInterval(t);
      used.clear();
    };
  }, [busy, flash]);

  // Mirror the reply being worked out into the Thoughts section, live.
  useEffect(() => {
    const lastUserIndex = messages.findLastIndex((m) => m.role === "user");
    if (lastUserIndex < 0) return;
    const question = messages[lastUserIndex].parts
      .map((p) => (p.type === "text" ? p.text : ""))
      .join(" ")
      .trim();
    const answer = messages.slice(lastUserIndex + 1).find((m) => m.role === "assistant");
    const message: MindUIMessage = answer ?? { id: `pending-${messages[lastUserIndex].id}`, role: "assistant", parts: [] };
    publishReply({ message, question, streaming: busy });
  }, [messages, busy, publishReply]);

  // Stick to the bottom while streaming, unless the user scrolled up.
  const scroller = useRef<HTMLDivElement>(null);
  const [atBottom, setAtBottom] = useState(true);
  const onScroll = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 80);
  }, []);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && atBottom) el.scrollTop = el.scrollHeight;
  }, [messages, atBottom]);
  const scrollToBottom = () => {
    const el = scroller.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  };

  // Auto-growing composer.
  const textarea = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = textarea.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [input]);
  useEffect(() => textarea.current?.focus(), [conversationId]);

  function submit(text = input) {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    if (error) clearError();
    setAtBottom(true);
    noteActivity();
    sendMessage({ text: trimmed });
    setInput("");
  }

  const lastAssistant = [...messages].reverse().find((m) => m.role === "assistant");

  return (
    <section className="relative flex h-full min-h-0 flex-col" aria-label="Chat">
      <div ref={scroller} onScroll={onScroll} className="scroll-thin min-h-0 flex-1 overflow-y-auto">
        {messages.length === 0 ? (
          <div className="mx-auto flex h-full max-w-2xl flex-col justify-center px-5 py-10">
            <div className="animate-fade-in">
              <div className="mb-5 size-12 rounded-full orb" aria-hidden />
              <h1 className="text-2xl font-semibold tracking-tight text-white">
                Hi, I&apos;m {botName}.
              </h1>
              <p className="mt-2 max-w-md text-ink-300">
                Everything you tell me becomes part of my mindmap, so I get more useful the more we talk. Watch it grow on the right.
              </p>
            </div>
            <div className="mt-8 grid gap-2.5 sm:grid-cols-2">
              {SUGGESTIONS.map((s, i) => (
                <button
                  key={s.title}
                  type="button"
                  onClick={() => submit(s.prompt)}
                  style={{ animationDelay: `${80 + i * 60}ms` }}
                  className="panel animate-fade-in rounded-xl px-4 py-3 text-left transition hover:border-glow-violet/40 hover:bg-white/[0.04]"
                >
                  <span className="block text-sm font-medium text-white">{s.title}</span>
                  <span className="mt-0.5 line-clamp-2 block text-xs text-ink-400">{s.prompt}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-6 px-4 py-6 sm:px-6">
            {messages.map((m) => (
              <Message
                key={m.id}
                message={m}
                isLast={m.id === lastAssistant?.id}
                streaming={busy && m.id === messages[messages.length - 1]?.id}
                onRegenerate={() => regenerate()}
              />
            ))}
            {status === "submitted" && messages[messages.length - 1]?.role === "user" && (
              <div className="flex gap-3 animate-fade-in">
                <div className="mt-1 size-7 shrink-0 rounded-full orb animate-pulse-soft" aria-hidden />
                <div className="flex h-9 items-center gap-1" aria-label="Thinking">
                  {[0, 1, 2].map((i) => (
                    <span key={i} className="size-1.5 rounded-full bg-ink-300 animate-pulse-soft" style={{ animationDelay: `${i * 180}ms` }} />
                  ))}
                </div>
              </div>
            )}
            {error && (
              <div role="alert" className="flex items-start gap-3 rounded-xl border border-rose-500/25 bg-rose-500/10 px-4 py-3 text-sm text-rose-100">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                <div className="flex-1">
                  <p>{error.message || "Something went wrong."}</p>
                  <button type="button" onClick={() => regenerate()} className="mt-1.5 text-xs font-medium text-rose-200 underline underline-offset-2 hover:text-white">
                    Try again
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {!atBottom && messages.length > 0 && (
        <button
          type="button"
          onClick={scrollToBottom}
          aria-label="Scroll to latest"
          className="panel absolute bottom-28 left-1/2 grid size-8 -translate-x-1/2 place-items-center rounded-full text-ink-200 hover:text-white"
        >
          <ArrowDown className="size-4" />
        </button>
      )}

      <div className="px-4 pb-4 pt-2 sm:px-6">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
          className="panel mx-auto flex max-w-3xl items-end gap-2 rounded-2xl p-2 pl-4 shadow-xl shadow-black/30 transition focus-within:border-glow-violet/40"
        >
          <textarea
            ref={textarea}
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              noteActivity();
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
            rows={1}
            placeholder={`Message ${botName}…`}
            aria-label="Message"
            className="max-h-[220px] min-h-[2.25rem] flex-1 resize-none bg-transparent py-2 text-base leading-relaxed text-white placeholder:text-ink-400 md:text-[0.95rem] focus:outline-none"
          />
          {busy ? (
            <button
              type="button"
              onClick={() => stop()}
              aria-label="Stop generating"
              className="grid size-9 shrink-0 place-items-center rounded-xl bg-white/10 text-white transition hover:bg-white/15"
            >
              <Square className="size-3.5 fill-current" />
            </button>
          ) : (
            <button
              type="submit"
              disabled={!input.trim()}
              aria-label="Send message"
              className="grid size-9 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-glow-violet to-glow-cyan text-ink-950 shadow-lg shadow-glow-violet/20 transition hover:brightness-110 disabled:from-ink-600 disabled:to-ink-600 disabled:text-ink-400 disabled:shadow-none"
            >
              <ArrowUp className="size-4" strokeWidth={2.5} />
            </button>
          )}
        </form>
        <p className="mx-auto mt-2 max-w-3xl text-center text-[11px] text-ink-500">
          Enter to send · Shift+Enter for a new line
        </p>
      </div>
    </section>
  );
}
