import { connection } from "next/server";
import { isMockMode } from "@/lib/mind/service";
import { getStore } from "@/lib/mind/store";

/** What the UI needs to know about how the server is configured. */
export async function GET() {
  await connection();
  const store = await getStore();
  return Response.json({
    storage: store.kind,
    demo: isMockMode(),
    webSearch: Boolean(process.env.TAVILY_API_KEY),
  });
}
