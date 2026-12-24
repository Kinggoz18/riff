import { httpError, readProjectAssets } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const found = await readProjectAssets((await ctx.params).id);
    return found ? Response.json(found) : Response.json({ message: "That project was not found.", hint: "Go back to Assets." }, { status: 404 });
  } catch (error) {
    const err = httpError(error);
    return Response.json({ message: "Assets could not be loaded.", hint: err.hint }, { status: err.status });
  }
}
