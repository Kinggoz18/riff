import { httpError, readSettingsSnapshot } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Which provider keys are saved, for the top bar. Never returns any part of a key. */
export async function GET() {
  try {
    const snap = await readSettingsSnapshot();
    return Response.json(Object.fromEntries(snap.providers.map((row) => [row.id, Boolean(snap.secrets[row.id]?.last4)])));
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
