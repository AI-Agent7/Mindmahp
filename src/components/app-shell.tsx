"use client";

import { generateId } from "ai";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import {
  MessageSquarePlus,
  PanelLeft,
  PanelRight,
  Settings2,
  Trash2,
  Network,
  MessageCircle,
  X,
  Rows2,
  LayoutGrid,
} from "lucide-react";
import type { MindUIMessage } from "@/lib/ai/agent";
import { api } from "@/lib/client/api";
import { DEFAULT_SETTINGS, type ConversationSummary, type Settings } from "@/lib/mind/types";
import { Chat } from "./chat";
import { IconButton, MapPanel } from "./map-panel";
import { MindProvider, useMind } from "./mind-provider";
import { SettingsDialog } from "./settings-dialog";
import { ThoughtsPanel } from "./thoughts-panel";
import { MoodBadge } from "./mood-badge";
import { ThoughtsProvider } from "./thoughts-provider";
import { layoutStore, type LayoutId } from "./layouts/config";
import { LayoutPicker, type Slots } from "./layouts/parts";
import { ImmersiveLayout, JournalLayout, MissionLayout, SheetLayout, StudioLayout, TabsLayout } from "./layouts/views";

const LAYOUT_VIEWS: Record<Exclude<LayoutId, "classic">, (p: { slots: Slots }) => React.ReactNode> = {
  mission: MissionLayout,
  immersive: ImmersiveLayout,
  tabs: TabsLayout,
  sheet: SheetLayout,
  journal: JournalLayout,
  studio: StudioLayout,
};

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
    const update = () => setOpen(vv.height < window.innerHeight * 0.75 && window.innerWidth < 768);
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
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileSidebar, setMobileSidebar] = useState(false);
  const [mapOpen, setMapOpen] = useState(true);
  const [mapExpanded, setMapExpanded] = useState(false);
  // On a phone the map sits above the chat by default, so it can be watched
  // growing while you talk; Chat or Map alone are one tap away.
  const [mobileTab, setMobileTab] = useState<"chat" | "both" | "map">("both");
  // Thoughts: a section under the map on wide screens, a strip above the chat on phones.
  const [thoughtsOpen, setThoughtsOpen] = useState(true);
  const [phoneThoughtsOpen, setPhoneThoughtsOpen] = useState(false);
  const keyboardOpen = useKeyboardOpen();
  const phoneThoughtsExpanded = phoneThoughtsOpen && !keyboardOpen;
  // null until this device's choice is read (avoids drawing one layout, then another).
  const layout = useSyncExternalStore(layoutStore.subscribe, layoutStore.get, () => null);
  const [pickerOpen, setPickerOpen] = useState(false);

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
      setMobileTab("chat");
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
    setMobileTab("chat");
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

  const badges = (
    <div className="hidden items-center gap-1.5 sm:flex">
      {status?.demo && (
        <span
          title="No AI Gateway key is set, so replies are scripted. Add AI_GATEWAY_API_KEY to use a real model."
          className="rounded-full border border-amber-400/30 bg-amber-400/10 px-2 py-0.5 text-[11px] font-medium text-amber-200"
        >
          Demo mode
        </span>
      )}
      {status?.storage === "local" && (
        <span
          title="Memory is saved to .data/mind.json. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to use Supabase."
          className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[11px] text-ink-300"
        >
          Local memory
        </span>
      )}
    </div>
  );

  const slots: Slots = {
    chat,
    sidebar,
    botName: settings.botName,
    keyboardOpen,
    openChats: () => setMobileSidebar(true),
    openSettings: () => setSettingsOpen(true),
    openPicker: () => setPickerOpen(true),
  };
  const View = layout && layout !== "classic" ? LAYOUT_VIEWS[layout] : null;

  return (
    <>
    {layout === null ? (
      <div className="grid h-dvh place-items-center bg-ink-950">
        <div className="size-8 rounded-full orb animate-pulse-soft" aria-label="Loading" />
      </div>
    ) : View ? (
      <View slots={slots} />
    ) : (
    <div className="app-backdrop flex h-dvh flex-col pb-[env(safe-area-inset-bottom)]">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-white/5 px-2.5">
        <IconButton label="Toggle chats" onClick={() => setSidebarOpen((v) => !v)} className="hidden md:grid">
          <PanelLeft className="size-4" />
        </IconButton>
        <IconButton label="Open chats" onClick={() => setMobileSidebar(true)} className="md:hidden">
          <PanelLeft className="size-4" />
        </IconButton>
        <MoodBadge botName={settings.botName} />
        {badges}

        <div className="ml-auto flex items-center gap-1">
          <div className="mr-1 flex rounded-lg bg-white/5 p-0.5 md:hidden" role="tablist">
            {(
              [
                ["chat", "Chat", MessageCircle],
                ["both", "Both", Rows2],
                ["map", "Map", Network],
              ] as const
            ).map(([t, label, Icon]) => (
              <button
                key={t}
                role="tab"
                aria-selected={mobileTab === t}
                aria-label={t === "both" ? "Map and chat together" : label}
                onClick={() => setMobileTab(t)}
                className={`flex h-7 items-center gap-1 rounded-md px-2 text-xs ${mobileTab === t ? "bg-white/10 text-white" : "text-ink-400"}`}
              >
                <Icon className="size-3.5" />
                {label}
              </button>
            ))}
          </div>
          <IconButton label="Change layout" onClick={() => setPickerOpen(true)}>
            <LayoutGrid className="size-4" />
          </IconButton>
          <IconButton label="Customize bot" onClick={() => setSettingsOpen(true)}>
            <Settings2 className="size-4" />
          </IconButton>
          <IconButton label={mapOpen ? "Hide mindmap" : "Show mindmap"} onClick={() => setMapOpen((v) => !v)} className="hidden md:grid" active={mapOpen}>
            <PanelRight className="size-4" />
          </IconButton>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        {sidebarOpen && (
          <aside className="hidden w-64 shrink-0 border-r border-white/5 md:block">{sidebar}</aside>
        )}

        {mobileTab !== "map" && (
          <div
            className={`order-2 min-h-0 overflow-hidden md:hidden ${phoneThoughtsExpanded ? (mobileTab === "both" ? "h-[30%] shrink-0" : "h-[45%] shrink-0") : ""}`}
          >
            <ThoughtsPanel compact expanded={phoneThoughtsExpanded} onToggle={() => setPhoneThoughtsOpen((v) => !v)} />
          </div>
        )}

        <main className={`order-3 min-h-0 min-w-0 flex-1 md:order-none ${mobileTab === "map" ? "hidden md:block" : ""}`}>
          {chat}
        </main>

        {(mapOpen || mobileTab !== "chat") && (
          <div
            className={`order-1 min-h-0 min-w-0 border-white/5 bg-ink-950/40 md:order-none md:border-l ${
              mobileTab === "map"
                ? "flex-1 md:flex-none"
                : mobileTab === "both"
                  ? `${keyboardOpen ? "h-[34%]" : phoneThoughtsExpanded ? "h-[32%]" : "h-[46%]"} shrink-0 border-b md:h-auto md:border-b-0`
                  : "hidden md:block"
            } ${mapOpen ? (mapExpanded ? "md:w-[62%]" : "md:w-[42%]") : "md:hidden"} transition-[width] duration-300`}
          >
            <div className="flex h-full min-h-0 flex-col">
              <div className="min-h-0 flex-1">
                <MapPanel expanded={mapExpanded} onToggleExpanded={() => setMapExpanded((v) => !v)} />
              </div>
              <div
                className={`hidden shrink-0 border-t border-white/5 md:block ${thoughtsOpen ? "h-[40%] min-h-56" : "h-9"} transition-[height] duration-300`}
              >
                <ThoughtsPanel expanded={thoughtsOpen} onToggle={() => setThoughtsOpen((v) => !v)} />
              </div>
            </div>
          </div>
        )}
      </div>

    </div>
    )}

      {mobileSidebar && (
        <div className={`theme-dark fixed inset-0 z-40 ${View ? "" : "md:hidden"}`} onClick={() => setMobileSidebar(false)}>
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
      <LayoutPicker
        open={pickerOpen}
        current={layout ?? "classic"}
        onPick={(id) => {
          layoutStore.set(id);
          setPickerOpen(false);
        }}
        onClose={() => setPickerOpen(false)}
      />
    </>
  );
}
