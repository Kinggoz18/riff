import { httpError, readAssetProjects } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return Response.json({ items: await readAssetProjects() });
  } catch (error) {
    const err = httpError(error);
    return Response.json({ message: "Assets could not be loaded.", hint: err.hint }, { status: err.status });
  }
}
