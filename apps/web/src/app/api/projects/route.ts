import { httpError, listProjectsLight } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return Response.json({ items: await listProjectsLight() });
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: "Projects could not be loaded.", hint: err.hint || "Reload the page." }, { status: err.status });
  }
}
