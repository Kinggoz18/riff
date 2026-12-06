import { invalidInput } from "../errors.js";
import { createFixtureProvider } from "./fixture-provider.js";
import { liveProviderAllowed } from "./live-mode.js";
import type { CatalogModel, ProviderKind } from "./models.js";
import { registerBundledProvider } from "./bundled.js";
import { providerDescriptor } from "./registry.js";
import { capabilitiesFromSchema, type OpenApiSchema } from "./schema.js";
import type { ProviderClient } from "./types.js";
import { withRequiredSettings } from "./required-settings.js";

export type { ProviderClient } from "./types.js";

const CACHE_MS = 10 * 60 * 1000;

type CacheEntry<T> = { at: number; value: T };
const cache = new Map<string, CacheEntry<unknown>>();
/** Kept with the descriptor it was built from: a provider registered again (an edited list of local models) gets a new one. */
const fakes = new Map<ProviderKind, { def: unknown; client: ProviderClient }>();

function stamp(key: string): string {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (Math.imul(h, 31) + key.charCodeAt(i)) | 0;
  return `${key.length}:${h}`;
}

export function createProviderClient(opts: {
  key: string;
  kind?: ProviderKind;
  fetch?: typeof fetch;
  timeoutMs?: number;
}): ProviderClient {
  const kind = opts.kind ?? "replicate";
  if (!liveProviderAllowed()) {
    const def = providerDescriptor(kind) ?? null;
    const existing = fakes.get(kind);
    if (existing && existing.def === def) return existing.client;
    const created = withRequiredSettings(def?.fake?.() ?? createFixtureProvider(kind));
    fakes.set(kind, { def, client: created });
    return created;
  }
  const def = providerDescriptor(kind);
  if (!def) throw invalidInput("That provider is not valid.", "Pick a provider from Settings.");
  const fetchFn = opts.fetch ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 20_000;
  const shared = { key: opts.key, fetch: fetchFn, timeoutMs, cache, cacheMs: CACHE_MS, stamp: stamp(`${kind}:${opts.key}`) };
  // Every client sends the settings a model has said it needs.
  return withRequiredSettings(def.create(shared));
}

// Replicate and Fal are the first, default provider extensions. They are registered here so the app works before any folder is
// read; Settings then reconciles with the extension folders on disk (a removed one is unregistered, a restored one comes back).
registerBundledProvider("replicate");
registerBundledProvider("fal");

export function clearProviderCache(): void {
  cache.clear();
  fakes.clear();
}

export function attachSchema(model: CatalogModel, schema: OpenApiSchema, versionId?: string): CatalogModel {
  return {
    ...model,
    schema,
    versionId: versionId ?? model.versionId,
    caps: capabilitiesFromSchema(schema, model.id),
  };
}
