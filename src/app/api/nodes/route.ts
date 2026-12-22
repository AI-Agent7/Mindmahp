import { errorResponse, readJson } from "@/lib/http";
import { upsertNode } from "@/lib/mind/service";
import { getStore } from "@/lib/mind/store";
import { ConflictError, nodeInputSchema } from "@/lib/mind/types";

/** Create a node by hand from the UI. Fails if the label is taken. */
export async function POST(req: Request) {
  try {
    const input = nodeInputSchema.parse(await readJson(req));
    const store = await getStore();
    if (await store.findNodeByLabel(input.label)) {
      throw new ConflictError(`A node called "${input.label}" already exists`);
    }
    const { node } = await upsertNode(input, store);
    return Response.json(node, { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
}
