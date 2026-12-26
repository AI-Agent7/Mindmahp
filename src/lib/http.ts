import "server-only";
import { ZodError } from "zod";
import { ConflictError, NotFoundError, NotReadyError } from "@/lib/mind/types";

/** Maps thrown errors to JSON responses with sensible status codes. */
export function errorResponse(err: unknown): Response {
  if (err instanceof ZodError) {
    return Response.json(
      { error: "Invalid request", issues: err.issues.map((i) => `${i.path.join(".")}: ${i.message}`) },
      { status: 400 },
    );
  }
  if (err instanceof NotFoundError) return Response.json({ error: err.message }, { status: 404 });
  if (err instanceof ConflictError) return Response.json({ error: err.message }, { status: 409 });
  if (err instanceof NotReadyError) return Response.json({ error: err.message }, { status: 503 });
  console.error("[mindmahp]", err);
  return Response.json({ error: "Something went wrong" }, { status: 500 });
}

export async function readJson(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    return {};
  }
}
