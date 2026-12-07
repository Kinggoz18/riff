import { httpError, readLibraryTrash } from "@/composition";
import { pageFromUrl } from "@/settings/page-params";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The signed-in person's Trash, newest deleted first. */
export async function GET(req: Request) {
  try {
    return Response.json(await readLibraryTrash(pageFromUrl(new URL(req.url))));
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: "Trash could not be loaded.", hint: err.hint || "Reload the page." }, { status: err.status });
  }
}
