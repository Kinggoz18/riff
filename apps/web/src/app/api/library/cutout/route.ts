import { httpError, makeCutout } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Remove a plain backdrop from a Library picture. `preview: true` returns a small PNG and saves nothing. */
export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as { assetId?: string; strength?: unknown; preview?: boolean; name?: string; mode?: string; again?: boolean; media?: string };
    return Response.json(await makeCutout(body));
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
