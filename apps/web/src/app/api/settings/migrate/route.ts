import { enqueueStorageMigrate, httpError } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  try {
    const job = await enqueueStorageMigrate();
    return Response.json({ id: job.id, status: job.status });
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
