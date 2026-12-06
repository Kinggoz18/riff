import { httpError, readModelRoster } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The models this service offers, where it chooses them (null in the free app). Model ids only, never a key. */
export async function GET() {
  try {
    return Response.json({ roster: await readModelRoster() }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
