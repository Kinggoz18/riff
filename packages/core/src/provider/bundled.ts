import { createFalAdapter } from "./fal/adapter.js";
import { registerProvider, unregisterProvider, type ProviderClientContext } from "./registry.js";
import { createReplicateAdapter } from "./replicate/adapter.js";
import type { ProviderClient } from "./types.js";

/**
 * The two providers that ship with Riff are provider extensions like any other: an installed folder with a manifest that
 * names a module. Their modules are bundled with the app (a `builtin:` main) so they run in the app's own process; a
 * provider from anywhere else runs in a process of its own. A person can remove them, or use others.
 */
const MODULES: Record<string, (ctx: ProviderClientContext) => ProviderClient> = {
  "builtin:replicate": (ctx) => createReplicateAdapter(ctx),
  "builtin:fal": (ctx) => createFalAdapter(ctx),
};

export type BundledProvider = {
  id: string;
  name: string;
  version: string;
  main: string;
  net: string[];
  key: { label: string; hint?: string; url?: string };
};

export const BUNDLED_PROVIDERS: readonly BundledProvider[] = [
  { id: "replicate", name: "Replicate", version: "1.0.0", main: "builtin:replicate", net: ["api.replicate.com", "replicate.com", "replicate.delivery"], key: { label: "Replicate API token", hint: "Starts with r8_", url: "https://replicate.com/account/api-tokens" } },
  { id: "fal", name: "Fal", version: "1.0.0", main: "builtin:fal", net: ["fal.ai", "fal.run", "fal.media"], key: { label: "Fal key", url: "https://fal.ai/dashboard/keys" } },
];

export function isBundledModule(main: string): boolean {
  return main in MODULES;
}

/** Register a provider whose module is bundled with the app. Its models come from the bundled model list, by provider id. */
export function registerBundledProvider(id: string, label?: string, key?: BundledProvider["key"]): boolean {
  const row = BUNDLED_PROVIDERS.find((p) => p.id === id);
  const create = row ? MODULES[row.main] : undefined;
  if (!row || !create) return false;
  registerProvider({ id: row.id, label: label ?? row.name, builtIn: true, key: key ?? row.key, create });
  return true;
}

export function unregisterBundledProvider(id: string): void {
  unregisterProvider(id);
}
