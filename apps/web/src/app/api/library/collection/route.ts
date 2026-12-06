import { httpError, readAssetCollection } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const query = new URL(req.url).searchParams;
  const pick = query.get("filter");
  const filter = pick === "video" || pick === "stills" || pick === "references" ? pick : "all";
  try {
    return Response.json(await readAssetCollection(filter, query.get("q") ?? undefined, { limit: 48, cursor: query.get("cursor") ?? undefined }));
  } catch (error) {
    const err = httpError(error);
    return Response.json({ message: "Assets could not be loaded.", hint: err.hint }, { status: err.status });
  }
}
