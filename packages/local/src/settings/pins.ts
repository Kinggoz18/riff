import { createProviderClient, presetCoverageErrors, uniquePresetPins, type ProviderKind } from "@riff/core";
import { logEvent } from "../worker/log.js";
import { mapPool, PIN_FETCH_CONCURRENCY } from "./key-test.js";

/** Table shape always. Live versions when a key is present. Never throws. */
export async function verifyPinnedPresets(opts: {
  getKey: (kind: ProviderKind) => string | null;
  fetchFn?: typeof fetch;
}): Promise<void> {
  const issues = presetCoverageErrors();
  if (issues.length) {
    logEvent({ event: "preset_pins", jobId: null, kind: "worker", code: "invalid", count: issues.length });
    return;
  }
  if (process.env.RIFF_E2E === "1") return;
  if (!opts.getKey("replicate") && !opts.getKey("fal")) return;
  const fetchFn = opts.fetchFn ?? fetch;
  const dead: Array<{ provider: ProviderKind; id: string }> = [];
  for (const kind of ["replicate", "fal"] as const) {
    const key = opts.getKey(kind);
    if (!key) continue;
    const client = createProviderClient({ key, kind, fetch: fetchFn, timeoutMs: 20_000 });
    const pins = uniquePresetPins().filter((p) => p.provider === kind);
    await mapPool(pins, PIN_FETCH_CONCURRENCY, async (pin) => {
      try {
        await client.getVersion(pin.id, pin.version);
      } catch {
        dead.push({ provider: kind, id: pin.id });
      }
    });
  }
  logEvent({
    event: "preset_pins",
    jobId: null,
    kind: "worker",
    code: dead.length ? "dead" : "ok",
    count: uniquePresetPins().length,
    dead: dead.length,
  });
}
