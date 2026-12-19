import { deleteLibraryReference, getLibraryReference, httpError, saveLibraryReference, UNEXPECTED_ERROR } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const row = await getLibraryReference(id);
    if (!row) return Response.json({ message: "The library could not be loaded.", hint: "Reload the page." }, { status: 404 });
    return Response.json(row);
  } catch {
    return Response.json({ message: "The library could not be loaded.", hint: "Reload the page." }, { status: 500 });
  }
}

export async function PUT(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const body = (await req.json()) as { name?: unknown; kind?: unknown; notes?: unknown; assetIds?: unknown };
    const row = await saveLibraryReference(body, id);
    return Response.json(row);
  } catch (e) {
    const err = httpError(e);
    return Response.json(
      { message: err.message === UNEXPECTED_ERROR.message ? "The reference could not be saved." : err.message, hint: err.hint || "Try again." },
      { status: err.status },
    );
  }
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const ok = await deleteLibraryReference(id);
    if (!ok) return Response.json({ message: "The library could not be loaded.", hint: "Reload the page." }, { status: 404 });
    return Response.json({ ok: true });
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
