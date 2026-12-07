import { httpError, runLibraryTrashAction } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Restore a file, remove one for good, or empty Trash. */
export async function POST(req: Request, ctx: { params: Promise<{ action: string }> }) {
  try {
    const { action } = await ctx.params;
    const body = (await req.json().catch(() => null)) as unknown;
    return Response.json(await runLibraryTrashAction(action, body ?? {}));
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
