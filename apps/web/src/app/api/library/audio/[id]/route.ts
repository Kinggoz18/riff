import { deleteLibraryAudio, httpError, readMediaDetails, renameMedia } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const row = await readMediaDetails((await ctx.params).id);
  return row?.kind === "audio" ? Response.json(row) : Response.json({ message: "The sound was not found." }, { status: 404 });
}

export async function PUT(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const body = (await req.json()) as { name?: unknown };
    return Response.json(await renameMedia((await ctx.params).id, body.name));
  } catch (error) {
    const err = httpError(error);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    if (!(await deleteLibraryAudio((await ctx.params).id))) return Response.json({ message: "The sound was not found.", hint: "Reload the page." }, { status: 404 });
    return Response.json({ ok: true });
  } catch (error) {
    const err = httpError(error);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
