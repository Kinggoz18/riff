import { httpError, listLibraryAvatars, saveLibraryAvatar, UNEXPECTED_ERROR } from "@/composition";
import { pageFromUrl } from "@/settings/page-params";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    return Response.json(await listLibraryAvatars(pageFromUrl(url), url.searchParams.get("q") ?? undefined));
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: "Avatars could not be loaded.", hint: err.hint || "Reload the page." }, { status: err.status });
  }
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { name?: unknown; look?: unknown; assetIds?: unknown; photoAssetId?: unknown; stylePackId?: unknown; traits?: unknown };
    const row = await saveLibraryAvatar(body);
    return Response.json(row);
  } catch (e) {
    const err = httpError(e);
    return Response.json(
      { message: err.message === UNEXPECTED_ERROR.message ? "The avatar could not be saved." : err.message, hint: err.hint || "Try again." },
      { status: err.status },
    );
  }
}
