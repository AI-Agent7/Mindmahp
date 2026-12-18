import { errorResponse } from "@/lib/http";
import { getStore } from "@/lib/mind/store";
import { NotFoundError, conversationIdSchema } from "@/lib/mind/types";

export async function GET(_req: Request, ctx: RouteContext<"/api/conversations/[id]">) {
  try {
    const id = conversationIdSchema.parse((await ctx.params).id);
    const store = await getStore();
    const convo = await store.getConversation(id);
    if (!convo) throw new NotFoundError("Conversation");
    return Response.json(convo);
  } catch (err) {
    return errorResponse(err);
  }
}

export async function DELETE(_req: Request, ctx: RouteContext<"/api/conversations/[id]">) {
  try {
    const id = conversationIdSchema.parse((await ctx.params).id);
    const store = await getStore();
    await store.deleteConversation(id);
    return new Response(null, { status: 204 });
  } catch (err) {
    return errorResponse(err);
  }
}
