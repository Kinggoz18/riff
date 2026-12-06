import { invalidInput } from "../errors.js";
import { registerProviderId, unregisterProviderId, type ProviderKind } from "./models.js";
import { registerProviderPresets, unregisterProviderPresets, type PresetRow } from "./presets.js";
import type { ProviderClient } from "./types.js";

/** What a provider needs to build a client for one saved key. */
export type ProviderClientContext = {
  key: string;
  fetch: typeof fetch;
  timeoutMs: number;
  cache: Map<string, { at: number; value: unknown }>;
  cacheMs: number;
  stamp: string;
};

/**
 * One provider, as the app sees it. Replicate and Fal are the first and default ones; an extension adds others through
 * the same shape. The client it builds speaks the `ProviderClient` contract: list models and their schemas, submit,
 * poll, cancel, and report listed prices as tariffs.
 */
export type ProviderDescriptor = {
  id: ProviderKind;
  label: string;
  builtIn: boolean;
  /** Settings, Keys: what the key field is called and where a person finds one. */
  key: { label: string; hint?: string; url?: string };
  create(ctx: ProviderClientContext): ProviderClient;
  /** The client used with no live calls (tests, dev, e2e). Absent: a generic recorded-fixture client. */
  fake?(): ProviderClient;
  /** Models offered per role and tier. Built-ins keep theirs in presets.json. */
  presets?: ReadonlyArray<Omit<PresetRow, "provider" | "default">>;
};

// Shared across the server's route bundles (see PROVIDER_KINDS).
const REGISTRY = Symbol.for("riff.providerRegistry");
const sharedRegistry = globalThis as typeof globalThis & { [REGISTRY]?: Map<ProviderKind, ProviderDescriptor> };
const providers: Map<ProviderKind, ProviderDescriptor> = (sharedRegistry[REGISTRY] ??= new Map());

export function registerProvider(def: ProviderDescriptor): void {
  if (providers.has(def.id) && providers.get(def.id)!.builtIn && !def.builtIn) throw invalidInput(`The provider id ${def.id} is already used.`, "Give the provider its own id, or remove the bundled one first.");
  if (!registerProviderId(def.id, def.label)) throw invalidInput(`The provider id ${def.id} is not valid.`, "Use lowercase letters, numbers and dashes, starting with a letter.");
  providers.set(def.id, def);
  if (def.presets) registerProviderPresets(def.id, def.presets);
}

export function unregisterProvider(id: ProviderKind): void {
  providers.delete(id);
  unregisterProviderPresets(id);
  unregisterProviderId(id);
}

export function providerDescriptor(id: ProviderKind): ProviderDescriptor | null {
  return providers.get(id) ?? null;
}

export function providerDescriptors(): ProviderDescriptor[] {
  return [...providers.values()];
}
