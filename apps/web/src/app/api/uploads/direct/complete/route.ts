import { finishDirectUpload, httpError } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Finishes an upload sent straight to storage: checked and saved as if the app had received it. */
export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as { key?: unknown; name?: unknown; reference?: unknown; recastSource?: unknown };
    return Response.json(await finishDirectUpload(body));
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
