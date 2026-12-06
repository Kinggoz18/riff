import { enqueueImproveTake, httpError } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Improve a finished take. Paid: the screen asks first with its price. */
export async function POST(req: Request) {
  try {
    const job = await enqueueImproveTake((await req.json()) as Parameters<typeof enqueueImproveTake>[0]);
    return Response.json({ id: job.id, status: job.status, kind: job.kind });
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
