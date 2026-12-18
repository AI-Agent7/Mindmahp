import { connection } from "next/server";
import { errorResponse, readJson } from "@/lib/http";
import { getStore } from "@/lib/mind/store";
import { settingsSchema } from "@/lib/mind/types";

export async function GET() {
  await connection();
  try {
    const store = await getStore();
    return Response.json(await store.getSettings());
  } catch (err) {
    return errorResponse(err);
  }
}

export async function PUT(req: Request) {
  try {
    const store = await getStore();
    const current = await store.getSettings();
    const next = settingsSchema.parse({ ...current, ...(await readJson(req) as object) });
    return Response.json(await store.saveSettings(next));
  } catch (err) {
    return errorResponse(err);
  }
}
