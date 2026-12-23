import { EDIT_OPS, parseRolePick } from "@riff/core";
import { httpError, readEditChoiceList } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The Extend lengths and Reframe shapes the Video edit model lists (nulls when it lists none, so the Editor keeps its own),
 * and the words each edit can take from the model set for it. With `op` and `model`, that edit's are the picked model's.
 */
export async function GET(req: Request) {
  try {
    const asked = new URL(req.url).searchParams;
    const op = EDIT_OPS.find((row) => row === asked.get("op")), model = parseRolePick(asked.get("model") ?? "");
    return Response.json(await readEditChoiceList(op && model ? { op, model } : null));
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
