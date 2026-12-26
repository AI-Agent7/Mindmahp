"use client";

import { generateId } from "ai";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { MessageSquarePlus, Trash2, X } from "lucide-react";
import type { MindUIMessage } from "@/lib/ai/agent";
import { api } from "@/lib/client/api";
import { DEFAULT_SETTINGS, type ConversationSummary, type Settings } from "@/lib/mind/types";
import { Chat } from "./chat";
import { IconButton } from "./map-panel";
import { MindProvider, useMind } from "./mind-provider";
import { SettingsDialog } from "./settings-dialog";
import { ThoughtsProvider } from "./thoughts-provider";
import { type Slots } from "./layouts/parts";
import { MissionLayout } from "./layouts/views";
import { BentoLayout, ImmersiveLayout, PortholeLayout } from "./layouts/concepts";

/** Review-only: ?ui=immersive | porthole | bento shows a redesign concept. */
const CONCEPTS = { immersive: ImmersiveLayout, porthole: PortholeLayout, bento: BentoLayout } as const;
function useConcept() {
  return useSyncExternalStore(
    () => () => undefined,
    () => new URLSearchParams(window.location.search).get("ui") as keyof typeof CONCEPTS | null,
    () => null,
  );
}


function writeConversationId(id: string) {
  const url = new URL(window.location.href);
  url.searchParams.set("c", id);
  window.history.replaceState(null, "", url);
}

function relativeDay(iso: string) {
  const d = new Date(iso);
  const days = Math.floor((Date.now() - d.getTime()) / 86_400_000);
  if (days < 1) return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (days < 7) return d.toLocaleDateString([], { weekday: "short" });
  return d.toLocaleDateString([], { month: "short", day: "numeric" });
}

/** True while the on-screen keyboard takes up a big part of the screen. */
function useKeyboardOpen() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    // ?kb (review pictures only) acts as if the keyboard were up.
    const forced = new URLSearchParams(window.location.search).has("kb");
    const update = () => setOpen(forced || (vv.height < window.innerHeight * 0.75 && window.innerWidth < 768));
    vv.addEventListener("resize", update);
    update();
    return () => vv.removeEventListener("resize", update);
  }, []);
  return open;
}

export function AppShell(props: { initialConversationId: string; isNewConversation: boolean }) {
  return (
    <MindProvider>
      <ThoughtsProvider>
        <Shell {...props} />
      </ThoughtsProvider>
    </MindProvider>
  );
}

type ActiveConversation = { id: string; messages: MindUIMessage[] | null };

function Shell({
  initialConversationId,
  isNewConversation,
}: {
  initialConversationId: string;
  isNewConversation: boolean;
}) {
  const { status } = useMind();
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  // messages === null while an existing conversation is loading.
  const [active, setActive] = useState<ActiveConversation>({
    id: initialConversationId,
    messages: isNewConversation ? [] : null,
  });
  const [mobileSidebar, setMobileSidebar] = useState(false);
  const keyboardOpen = useKeyboardOpen();

  const loadConversations = useCallback(() => {
    api.conversations().then(setConversations).catch(() => undefined);
  }, []);

  /** Fetches a conversation's messages; resolves to [] for unknown ids. */
  const loadMessages = useCallback(
    (id: string) =>
      api
        .conversation(id)
        .then((convo) => convo.messages as MindUIMessage[])
        .catch(() => [] as MindUIMessage[])
        .then((messages) => setActive((cur) => (cur.id === id ? { id, messages } : cur))),
    [],
  );

  const openConversation = useCallback(
    (id: string) => {
      writeConversationId(id);
      setMobileSidebar(false);
      setActive({ id, messages: null });
      loadMessages(id);
    },
    [loadMessages],
  );

  const newConversation = useCallback(() => {
    const id = generateId();
    writeConversationId(id);
    setActive({ id, messages: [] });
    setMobileSidebar(false);
  }, []);

  // Initial load: settings, chat list, and the conversation from the URL.
  useEffect(() => {
    api.settings().then(setSettings).catch(() => undefined);
    loadConversations();
    writeConversationId(initialConversationId);
    if (!isNewConversation) loadMessages(initialConversationId);
  }, [loadConversations, loadMessages, initialConversationId, isNewConversation]);

  async function deleteConversation(id: string) {
    await api.deleteConversation(id).catch(() => undefined);
    setConversations((list) => list.filter((c) => c.id !== id));
    if (active.id === id) newConversation();
  }

  const sidebar = (
    <nav className="flex h-full flex-col" aria-label="Conversations">
      <div className="p-3">
        <button
          type="button"
          onClick={newConversation}
          className="flex h-9 w-full items-center gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-3 text-sm text-ink-100 transition hover:border-glow-violet/40 hover:bg-white/[0.06]"
        >
          <MessageSquarePlus className="size-4 text-glow-violet" /> New chat
        </button>
      </div>
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {conversations.length === 0 ? (
          <p className="px-3 py-2 text-xs text-ink-500">Your chats will show up here.</p>
        ) : (
          <ul className="space-y-0.5">
            {conversations.map((c) => (
              <li key={c.id} className="group relative">
                <button
                  type="button"
                  onClick={() => openConversation(c.id)}
                  aria-current={active.id === c.id ? "page" : undefined}
                  className={`flex w-full items-center gap-2 rounded-lg py-2 pl-3 pr-8 text-left text-sm transition ${
                    active.id === c.id ? "bg-white/[0.07] text-white" : "text-ink-300 hover:bg-white/[0.04] hover:text-ink-100"
                  }`}
                >
                  <span className="min-w-0 flex-1 truncate">{c.title}</span>
                  <span className="shrink-0 text-[10px] text-ink-500 group-hover:hidden">{relativeDay(c.updatedAt)}</span>
                </button>
                <button
                  type="button"
                  onClick={() => deleteConversation(c.id)}
                  aria-label={`Delete chat ${c.title}`}
                  className="absolute right-1.5 top-1/2 hidden size-6 -translate-y-1/2 place-items-center rounded-md text-ink-400 hover:bg-white/10 hover:text-rose-300 group-hover:grid focus:grid"
                >
                  <Trash2 className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </nav>
  );

  const chat = (
    <>
          {active.messages ? (
            <Chat
              key={active.id}
              conversationId={active.id}
              initialMessages={active.messages}
              botName={settings.botName}
              onActivity={loadConversations}
            />
          ) : (
            <div className="grid h-full place-items-center">
              <div className="size-8 rounded-full orb animate-pulse-soft" aria-label="Loading conversation" />
            </div>
          )}
    </>
  );


  const conceptId = useConcept();
  const Concept = conceptId ? CONCEPTS[conceptId] : undefined;
  const slots: Slots = {
    chat,
    sidebar,
    botName: settings.botName,
    keyboardOpen,
    openChats: () => setMobileSidebar(true),
    openSettings: () => setSettingsOpen(true),
  };

  return (
    <>
      {Concept ? <Concept slots={slots} /> : <MissionLayout slots={slots} />}

      {mobileSidebar && (
        <div className="theme-dark fixed inset-0 z-40" onClick={() => setMobileSidebar(false)}>
          <div className="absolute inset-0 bg-black/60" />
          <aside className="panel absolute inset-y-0 left-0 w-72 animate-fade-in" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-end p-2">
              <IconButton label="Close chats" onClick={() => setMobileSidebar(false)}>
                <X className="size-4" />
              </IconButton>
            </div>
            {sidebar}
          </aside>
        </div>
      )}

      <SettingsDialog
        open={settingsOpen}
        settings={settings}
        status={status}
        onClose={() => setSettingsOpen(false)}
        onSaved={setSettings}
      />
    </>
  );
}
