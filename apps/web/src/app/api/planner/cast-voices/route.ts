import { httpError, readCastVoices, writeCastVoice } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Each person's saved voice in a project: the sample to play and the words that describe it. */
export async function GET(req: Request) {
  try {
    return Response.json(await readCastVoices(new URL(req.url).searchParams.get("projectId") ?? ""));
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}

/** Replace someone's voice with a sound from Assets, change its words, or remove the sample. */
export async function POST(req: Request) {
  try {
    return Response.json(await writeCastVoice(await req.json().catch(() => ({}))));
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
