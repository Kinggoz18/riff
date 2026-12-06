import { httpError, readGenerateCapsFor } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Output limits for the model picks of one job: ?video=fal:owner/name&image=...&imageEdit=... */
export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    return Response.json(
      await readGenerateCapsFor({
        video: url.searchParams.get("video"),
        image: url.searchParams.get("image"),
        imageEdit: url.searchParams.get("imageEdit"),
      }),
    );
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
