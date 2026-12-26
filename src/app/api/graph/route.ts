import { connection } from "next/server";
import { errorResponse } from "@/lib/http";
import { getStore } from "@/lib/mind/store";
import { listTraces } from "@/lib/mind/traces";

export async function GET() {
  await connection();
  try {
    const store = await getStore();
    const graph = await store.getGraph();
    const traces = await listTraces(store, graph).catch((err) => {
      console.error("[mindmahp] traces failed", err);
      return [];
    });
    return Response.json({ ...graph, traces });
  } catch (err) {
    return errorResponse(err);
  }
}
