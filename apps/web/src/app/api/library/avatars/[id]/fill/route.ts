import { fillMissingAvatarViews, httpError } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const row = await fillMissingAvatarViews(id);
    return Response.json(row);
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint || "Try again." }, { status: err.status });
  }
}
