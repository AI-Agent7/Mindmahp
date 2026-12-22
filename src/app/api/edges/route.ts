import { errorResponse, readJson } from "@/lib/http";
import { getStore } from "@/lib/mind/store";
import { edgeInputSchema } from "@/lib/mind/types";

export async function POST(req: Request) {
  try {
    const input = edgeInputSchema.parse(await readJson(req));
    const store = await getStore();
    return Response.json(await store.createEdge(input), { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
}
