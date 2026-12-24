import { connection } from "next/server";
import { errorResponse } from "@/lib/http";
import { getStore } from "@/lib/mind/store";

/** How he feels now (newest first), with a short history. */
export async function GET() {
  await connection();
  try {
    const store = await getStore();
    return Response.json(await store.listMoods(12));
  } catch (err) {
    return errorResponse(err);
  }
}
