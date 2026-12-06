import { httpError, saveGenerateUpload } from "@/composition";
import { readUpload } from "@/uploads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const file = await readUpload(req);
    try { return Response.json(await saveGenerateUpload(file, new URL(req.url).searchParams.get("reference") === "1")); }
    finally { await file.cleanup(); }
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
