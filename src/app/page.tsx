import { generateId } from "ai";
import { connection } from "next/server";
import { Suspense } from "react";
import { AppShell } from "@/components/app-shell";

export default function Home({ searchParams }: PageProps<"/">) {
  return (
    <Suspense fallback={<Splash />}>
      <ShellWithConversation searchParams={searchParams} />
    </Suspense>
  );
}

/** Resolves which conversation to open from `?c=` (or starts a new one). */
async function ShellWithConversation({ searchParams }: Pick<PageProps<"/">, "searchParams">) {
  const { c } = await searchParams;
  await connection();
  const requested = typeof c === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(c) ? c : null;
  return <AppShell initialConversationId={requested ?? generateId()} isNewConversation={!requested} />;
}

function Splash() {
  return (
    <div className="app-backdrop grid h-dvh place-items-center">
      <div className="size-10 rounded-full orb animate-pulse-soft" aria-label="Loading" />
    </div>
  );
}
