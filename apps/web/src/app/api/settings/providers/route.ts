import { isProviderKind } from "@riff/core";
import { httpError, readSettingsSnapshot } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Which provider keys are saved, for the top bar and the Model lists in Create, Home and Planner. Never returns any part of a
 * key. Read from the keys themselves, not the provider list: where the service owns the settings the snapshot lists no
 * providers, yet its keys are set, and without them no model could be listed.
 */
export async function GET() {
  try {
    const snap = await readSettingsSnapshot();
    return Response.json(Object.fromEntries(Object.entries(snap.secrets).filter(([id]) => isProviderKind(id)).map(([id, row]) => [id, Boolean(row.last4)])));
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
