import { httpError, addTools, removeTool } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST { server, tools }: add the chosen tools to extensions.json. */
export async function POST(req: Request) {
  try {
    return Response.json(await addTools((await req.json()) as Parameters<typeof addTools>[0]));
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}

/** DELETE { id }: take one tool out of extensions.json. */
export async function DELETE(req: Request) {
  try {
    const body = (await req.json()) as { id?: unknown };
    return Response.json(await removeTool(typeof body.id === "string" ? body.id : ""));
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
