import type { Deployment } from "../deployment.js";
import { RECAST_ONLY_MODELS } from "../jobs/recast-ids.js";
import { parseRolePick, PROVIDER_KINDS, providerLabel, taskTwin, type ProviderKind } from "./models.js";
import { listedPresetId, presetDisplayName, providerPresets } from "./presets.js";

/** What naming a model depends on. `recastNaming` absent reads as "model", as before it existed. */
type Names = Pick<Deployment, "providerNames"> & Partial<Pick<Deployment, "recastNaming">>;

// The running deployment's choice, for errors raised deep in jobs that are not handed the deployment. Set once at start
// by the runtime and the web app (`recordProviderNames`); shared across the server's route bundles like the provider list.
const NAMES = Symbol.for("riff.providerNames");
const shared = globalThis as typeof globalThis & { [NAMES]?: { providerNames: Deployment["providerNames"] } };
const running: Names = (shared[NAMES] ??= { providerNames: "shown" });

/** Records whether this process names providers, and how it names Recast, from its deployment record. */
export function recordProviderNames(deployment: Names): void {
  running.providerNames = deployment.providerNames;
  running.recastNaming = deployment.recastNaming ?? "model";
}

/** The running deployment's choice, as `recordProviderNames` recorded it ("shown" until then). */
export function runningProviderNames(): Names {
  return running;
}

/** A provider's own namespace at the start of a model id ("fal-ai/flux"), which would name the provider. */
const PROVIDER_PREFIX = /^fal-ai\//i;

/** The pinned name of a model, from the presets, when Riff lists it, or lists its endpoint for the other task. */
function pinnedName(provider: ProviderKind | null | undefined, id: string): string | null {
  const bare = id.split(":")[0] ?? id;
  const twin = taskTwin(bare);
  const pins = providerPresets().filter((p) => !provider || p.provider === provider);
  const row = pins.find((p) => p.id === id || p.id === bare || listedPresetId(p) === id) ?? (twin ? pins.find((p) => p.id === twin) : undefined);
  return row ? presetDisplayName(row) : null;
}

/** Models only Recast runs (none is a listed model), which a plain-named Recast never names. */
const RECAST_ONLY = new Set(RECAST_ONLY_MODELS);

/** "Recast" for a model only Recast runs, where Recast is named plainly; null otherwise. */
function plainRecast(deployment: Names, id: string): string | null {
  return deployment.recastNaming === "plain" && RECAST_ONLY.has(id.split(":")[0] ?? id) ? "Recast" : null;
}

/**
 * A model as screens name it, with no provider: the pinned name when Riff lists the model, else its id. Where provider
 * names are hidden, an id that starts with a provider's own namespace loses it ("fal-ai/birefnet/v2" reads "birefnet/v2").
 * Where Recast is named plainly, a model only Recast runs reads "Recast".
 */
export function modelName(deployment: Names, model: { provider?: ProviderKind | null; id: string }): string {
  const recast = plainRecast(deployment, model.id);
  if (recast) return recast;
  const pinned = pinnedName(model.provider, model.id);
  if (pinned) return pinned;
  return deployment.providerNames === "hidden" ? model.id.replace(PROVIDER_PREFIX, "") : model.id;
}

/**
 * The model a job used, as History, job details and "See what's sent" show it: its id where providers are named (people
 * there choose models by id), and its name where they are not.
 */
export function jobModel(deployment: Names, id: string): string {
  const recast = plainRecast(deployment, id);
  if (recast) return recast;
  if (deployment.providerNames !== "hidden") return id;
  // A job saved before its first call keeps the pick it was asked with ("fal:alibaba/…"), which names the provider.
  const pick = PROVIDER_KINDS.some((kind) => id.toLowerCase().startsWith(`${kind}:`)) ? parseRolePick(id) : null;
  return modelName(deployment, pick ?? { id });
}


/**
 * The one label every screen, email and agent answer uses for a model. Where people pick between providers (the free
 * app) it says which one runs the model, "Qwen Image 3 · Fal"; where the service chooses (`providerNames` "hidden"),
 * only the model, "Qwen Image 3". `name` is a name the caller already has, such as a listed model's.
 */
export function modelLabel(deployment: Names, model: { provider: ProviderKind; id: string }, name?: string | null): string {
  const parts = modelLabelParts(deployment, model, name);
  return parts.provider ? `${parts.name} · ${parts.provider}` : parts.name;
}

/** `modelLabel` in its two parts, for a screen that styles the provider apart; `provider` is null where names are hidden. */
export function modelLabelParts(deployment: Names, model: { provider: ProviderKind; id: string }, name?: string | null): { name: string; provider: string | null } {
  return { name: name?.trim() || modelName(deployment, model), provider: deployment.providerNames === "hidden" ? null : providerLabel(model.provider) };
}

/**
 * What a screen says when a model's key is missing. Where people bring keys, which key to add; where the service holds
 * them, only that the model can't run now, since the person can do nothing about a key.
 */
export function missingKeyLine(deployment: Names, provider: ProviderKind): { message: string; hint: string } {
  return deployment.providerNames === "hidden"
    ? { message: "This model isn't available right now.", hint: "Try again in a little while, or pick another model." }
    : { message: `No ${providerLabel(provider)} key is saved.`, hint: "Add the matching key and test again." };
}
