import { PROVIDER_KINDS, registerProviderId, registerProviderPresets, unregisterProviderId, type PresetRow } from "@riff/core";
import { getJson } from "./api";

type Catalog = { providers: Array<{ id: string; label: string; builtIn: boolean; presets: PresetRow[] }> };
let pending: Promise<void> | null = null;

/**
 * The browser's copy of the provider list only knows Replicate and Fal until this runs. It adds the providers an extension
 * registered on the server, so their names and models show in selects. Safe to call often: it fetches once per page load.
 */
export function ensureProviderCatalog(force = false): Promise<void> {
  if (force) pending = null;
  pending ??= getJson<Catalog>("/api/settings/provider-catalog").then((got) => {
    if (!got.ok) { pending = null; return; }
    // The server's list wins: a bundled provider that was removed is dropped here too, and one that was restored comes back.
    const ids = new Set((got.data.providers ?? []).map((row) => row.id));
    for (const id of [...PROVIDER_KINDS]) if (!ids.has(id)) unregisterProviderId(id);
    for (const row of got.data.providers ?? []) {
      registerProviderId(row.id, row.label);
      if (!row.builtIn) registerProviderPresets(row.id, row.presets);
    }
  });
  return pending;
}
