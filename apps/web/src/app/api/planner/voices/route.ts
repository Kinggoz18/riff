import { parseRolePick } from "@riff/core";
import { httpError, readSpeechVoiceChoices } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The voices on offer for the speech model, for choosing one per person, and whether another name may be typed. */
export async function GET(req: Request) {
  try {
    return Response.json(await readSpeechVoiceChoices(parseRolePick(new URL(req.url).searchParams.get("model") ?? "")));
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
