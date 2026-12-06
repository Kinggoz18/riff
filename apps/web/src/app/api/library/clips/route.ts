import { httpError, listLibraryClips } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return Response.json(await listLibraryClips());
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint || "Reload the page." }, { status: err.status });
  }
}
