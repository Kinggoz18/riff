import { forgetVerdicts, httpError } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Clears what Riff learned from kept, used and reshot takes. The UI asks for a confirm first. */
export async function DELETE() {
  try {
    return Response.json({ removed: await forgetVerdicts() });
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: "That could not be cleared.", hint: err.hint || "Try again." }, { status: err.status });
  }
}
