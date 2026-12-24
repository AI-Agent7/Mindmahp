import { connection } from "next/server";
import { errorResponse } from "@/lib/http";
import { prepareThought, streamThought } from "@/lib/mind/muse";
import { getStore } from "@/lib/mind/store";
import { canThink } from "@/lib/mind/thinking";

export const maxDuration = 60;

/** His journal: the latest thoughts, newest first. */
export async function GET() {
  await connection();
  try {
    const store = await getStore();
    return Response.json(await store.listThoughts(40));
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * Has a new thought now (the app calls this while nobody is chatting) and
 * streams it word by word. Limited on the server, whatever the client asks.
 */
export async function POST() {
  try {
    const store = await getStore();
    const verdict = await canThink(store, "idle");
    if (!verdict.ok) {
      return Response.json(
        { error: verdict.reason === "daily" ? "Enough thinking for today" : "Thought recently", retryAfterMs: verdict.retryAfterMs },
        { status: 429, headers: { "retry-after": String(Math.ceil(verdict.retryAfterMs / 1000)) } },
      );
    }
    const prepared = await prepareThought(store);
    if (!prepared) return Response.json({ error: "Nothing to think about yet", retryAfterMs: 600_000 }, { status: 409 });
    return new Response(streamThought(store, prepared, "idle"), {
      headers: {
        "content-type": "text/plain; charset=utf-8",
        "cache-control": "no-store",
        "x-thought-nodes": prepared.nodeIds.join(","),
        "x-thought-links": prepared.linkIds.join(","),
      },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
