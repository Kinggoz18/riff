import { httpError, readRecastSourceFacts, saveRecastSource } from "@/composition";
import { readUpload } from "@/uploads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const file = await readUpload(req);
    try { return Response.json(await saveRecastSource(file)); }
    finally { await file.cleanup(); }
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}

/** A saved clip's length, whether it has a soundtrack and its suggested motion guide, for a source chosen from Editor or Assets. */
export async function GET(req: Request) {
  try {
    const assetId = new URL(req.url).searchParams.get("assetId") ?? "";
    if (!/^ast_[0-9A-Za-z]{10,40}$/.test(assetId)) return Response.json({ message: "That clip was not found.", hint: "Refresh the page and try again." }, { status: 404 });
    return Response.json(await readRecastSourceFacts(assetId));
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
