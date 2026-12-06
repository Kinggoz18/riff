import { httpError, readModelLimits } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Limits the app reads from each model's live schema: prompt length, reference pictures and clips. */
export async function GET() {
  try {
    return Response.json({ models: await readModelLimits() });
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
