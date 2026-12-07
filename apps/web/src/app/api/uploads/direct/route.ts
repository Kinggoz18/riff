import { httpError, startDirectUpload } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Starts an upload straight to storage, where the deployment sends them that way; `{ direct: false }` otherwise. */
export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as { type?: unknown; size?: unknown };
    return Response.json(await startDirectUpload(body), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
