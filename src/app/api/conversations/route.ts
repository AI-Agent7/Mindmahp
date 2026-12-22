import { connection } from "next/server";
import { errorResponse } from "@/lib/http";
import { getStore } from "@/lib/mind/store";

export async function GET() {
  await connection();
  try {
    const store = await getStore();
    return Response.json(await store.listConversations());
  } catch (err) {
    return errorResponse(err);
  }
}
