import { httpError, reshootAvatarView } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const body = (await req.json()) as { label?: unknown };
    const label = typeof body.label === "string" ? body.label : "";
    const row = await reshootAvatarView(id, label);
    return Response.json(row);
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint || "Try again." }, { status: err.status });
  }
}
