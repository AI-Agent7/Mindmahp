import { errorResponse } from "@/lib/http";
import { getStore } from "@/lib/mind/store";

export async function DELETE(_req: Request, ctx: RouteContext<"/api/edges/[id]">) {
  try {
    const { id } = await ctx.params;
    const store = await getStore();
    await store.deleteEdge(id);
    return new Response(null, { status: 204 });
  } catch (err) {
    return errorResponse(err);
  }
}
