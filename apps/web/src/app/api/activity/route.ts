import { httpError, readActivity } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return Response.json(await readActivity());
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: "Activity could not be loaded.", hint: err.hint || "Close it and open it again." }, { status: err.status });
  }
}
