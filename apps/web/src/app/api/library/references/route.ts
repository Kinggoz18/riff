import { httpError, listLibraryReferences, saveLibraryReference, UNEXPECTED_ERROR } from "@/composition";
import { pageFromUrl } from "@/settings/page-params";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const q = url.searchParams.get("q") ?? undefined;
    return Response.json(await listLibraryReferences(q, pageFromUrl(url)));
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: "The library could not be loaded.", hint: err.hint || "Reload the page." }, { status: err.status });
  }
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { name?: unknown; kind?: unknown; notes?: unknown; assetIds?: unknown };
    const row = await saveLibraryReference(body);
    return Response.json(row);
  } catch (e) {
    const err = httpError(e);
    return Response.json(
      { message: err.message === UNEXPECTED_ERROR.message ? "The reference could not be saved." : err.message, hint: err.hint || "Try again." },
      { status: err.status },
    );
  }
}
