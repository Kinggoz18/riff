import { enqueueSourceTrim, httpError } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const job = await enqueueSourceTrim((await req.json()) as Parameters<typeof enqueueSourceTrim>[0]);
    return Response.json({ id: job.id, status: job.status, result: job.result ?? null });
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
