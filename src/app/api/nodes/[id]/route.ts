import { errorResponse, readJson } from "@/lib/http";
import { patchNode } from "@/lib/mind/service";
import { getStore } from "@/lib/mind/store";
import { NotFoundError, nodePatchSchema } from "@/lib/mind/types";

export async function GET(_req: Request, ctx: RouteContext<"/api/nodes/[id]">) {
  try {
    const { id } = await ctx.params;
    const store = await getStore();
    const node = await store.getNode(id);
    if (!node) throw new NotFoundError("Node");
    return Response.json(node);
  } catch (err) {
    return errorResponse(err);
  }
}

export async function PATCH(req: Request, ctx: RouteContext<"/api/nodes/[id]">) {
  try {
    const { id } = await ctx.params;
    const raw = (await readJson(req)) as Record<string, unknown>;
    // Only apply fields that were actually sent (the schema adds defaults).
    const parsed = nodePatchSchema.parse(raw);
    const patch = Object.fromEntries(
      Object.entries(parsed).filter(([k]) => k in raw),
    ) as typeof parsed;
    return Response.json(await patchNode(id, patch));
  } catch (err) {
    return errorResponse(err);
  }
}

export async function DELETE(_req: Request, ctx: RouteContext<"/api/nodes/[id]">) {
  try {
    const { id } = await ctx.params;
    const store = await getStore();
    await store.deleteNode(id);
    return new Response(null, { status: 204 });
  } catch (err) {
    return errorResponse(err);
  }
}
