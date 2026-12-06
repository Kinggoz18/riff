import { httpError, readSpeechVoiceChoices } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The voices on offer for the speech model, for choosing one per person, and whether another name may be typed. */
export async function GET() {
  try {
    return Response.json(await readSpeechVoiceChoices());
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
