import { httpError, listLibraryAudio } from "@/composition";
import { pageFromUrl } from "@/settings/page-params";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    return Response.json(await listLibraryAudio(url.searchParams.get("q") ?? undefined, pageFromUrl(url)));
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: "The library could not be loaded.", hint: err.hint || "Reload the page." }, { status: err.status });
  }
}
