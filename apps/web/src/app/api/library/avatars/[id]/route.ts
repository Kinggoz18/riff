import { deleteLibraryAvatar, getLibraryAvatar, httpError, patchLibraryAvatar, UNEXPECTED_ERROR } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const row = await getLibraryAvatar(id);
    if (!row) return Response.json({ message: "Avatars could not be loaded.", hint: "Reload the page." }, { status: 404 });
    return Response.json(row);
  } catch {
    return Response.json({ message: "Avatars could not be loaded.", hint: "Reload the page." }, { status: 500 });
  }
}

export async function PUT(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const body = (await req.json()) as { name?: unknown; look?: unknown; locked?: unknown };
    const row = await patchLibraryAvatar(id, body);
    return Response.json(row);
  } catch (e) {
    const err = httpError(e);
    return Response.json(
      { message: err.message === UNEXPECTED_ERROR.message ? "The avatar could not be saved." : err.message, hint: err.hint || "Try again." },
      { status: err.status },
    );
  }
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const ok = await deleteLibraryAvatar(id);
    if (!ok) return Response.json({ message: "Avatars could not be loaded.", hint: "Reload the page." }, { status: 404 });
    return Response.json({ ok: true });
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
