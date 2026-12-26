import { errorResponse, readJson } from "@/lib/http";
import { getStore } from "@/lib/mind/store";

/**
 * Clears all memories and connections (a private copy is kept first).
 * Signed-in only: the proxy turns away any /api request without the session
 * cookie. It also has to come from this site's own page (no cross-site
 * form posts) and carry an explicit confirmation.
 */
export async function POST(req: Request) {
  try {
    const origin = req.headers.get("origin");
    const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
    if (origin && host && new URL(origin).host !== host) {
      return Response.json({ error: "Not allowed" }, { status: 403 });
    }
    const body = (await readJson(req).catch(() => ({}))) as { confirm?: unknown };
    if (body?.confirm !== "clear-memories") {
      return Response.json({ error: "Confirmation missing" }, { status: 400 });
    }
    const store = await getStore();
    return Response.json(await store.resetMemories());
  } catch (err) {
    return errorResponse(err);
  }
}
