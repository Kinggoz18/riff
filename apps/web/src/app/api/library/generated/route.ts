import { httpError, listLibraryGenerated } from "@/composition";
import { pageFromUrl } from "@/settings/page-params";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const q = url.searchParams.get("q") ?? undefined;
    return Response.json(await listLibraryGenerated(q, pageFromUrl(url), url.searchParams.get("kind") === "clip" ? "clip" : url.searchParams.get("kind") === "still" ? "still" : undefined));
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: "The library could not be loaded.", hint: err.hint || "Reload the page." }, { status: err.status });
  }
}
