import { httpError, readImproveOptionList } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** What the Improve sheet may offer for the Video edit model, read from its live schema. */
export async function GET() {
  try {
    return Response.json(await readImproveOptionList());
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
