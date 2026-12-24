import { thinkOnce, prepareThought } from "@/lib/mind/muse";
import { getStore } from "@/lib/mind/store";
import { canThink } from "@/lib/mind/thinking";

export const maxDuration = 60;

/**
 * Called by the Vercel schedule so he keeps thinking while the app is closed.
 * Only the scheduler knows CRON_SECRET.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return new Response("Unauthorized", { status: 401 });
  }
  try {
    const store = await getStore();
    const verdict = await canThink(store, "scheduled");
    if (!verdict.ok) return Response.json({ skipped: verdict.reason });
    const prepared = await prepareThought(store);
    if (!prepared) return Response.json({ skipped: "empty" });
    const thought = await thinkOnce(store, prepared, "scheduled");
    return Response.json({ thought: thought?.id ?? null });
  } catch (err) {
    console.error("[mindmahp] scheduled thought failed", err);
    return Response.json({ error: "failed" }, { status: 500 });
  }
}
