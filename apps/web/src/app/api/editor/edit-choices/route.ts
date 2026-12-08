import { httpError, readEditChoiceList } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The Extend lengths and Reframe shapes the Video edit model lists (nulls when it lists none, so the Editor keeps its own),
 * and the words each edit can take from the model set for it.
 */
export async function GET() {
  try {
    return Response.json(await readEditChoiceList());
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
