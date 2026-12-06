import { httpError, previewRecastPairing } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    return Response.json(await previewRecastPairing((await req.json()) as { sourceAssetId?: unknown; references?: unknown; mode?: unknown; replaceRole?: unknown; motionGuide?: unknown }));
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
