import { invalidInput, RiffError } from "../errors.js";
import type { IsoTime } from "../types.js";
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

/**
 * What every client shares about the paid calls in flight, kept on the process (the route bundles and the worker load
 * this module more than once):
 * - `owners`: the provider that made a prediction, for a call picked up again (`notePredictionProvider`). A client for
 *   another provider passes that prediction's reads and cancels to its owner, so a worker restarted after the service
 *   switched providers still asks the one that ran the call.
 * - `lookFirst`: submits whose earlier send may have reached the provider without an answer, by idempotency key, with
 *   the earliest time it could have been made. Such a submit first looks for the prediction it made (`findSubmitted`),
 *   where the provider offers that, and is sent again only when there is none.
 * - `keys`: where a client for another provider gets its key.
 */
type CallState = {
  owners: Map<string, ProviderKind>;
  lookFirst: Map<string, { since: IsoTime; send: boolean }>;
  /** Predictions some call already holds, so a lookup never takes another call's prediction for its own. */
  held: Set<string>;
  keys: ((kind: ProviderKind) => string | null | undefined) | null;
};
const CALLS = Symbol.for("riff.providerCalls");
const sharedCalls = globalThis as typeof globalThis & { [CALLS]?: CallState };
const calls: CallState = (sharedCalls[CALLS] ??= { owners: new Map(), lookFirst: new Map(), held: new Set(), keys: null });
/** The most predictions remembered as held; the oldest are forgotten first. */
const HELD_MAX = 5000;

function hold(predictionId: string): void {
  calls.held.add(predictionId);
  for (const old of calls.held) {
    if (calls.held.size <= HELD_MAX) break;
    calls.held.delete(old);
  }
}

/** Where a client for another provider gets its key: the saved keys in the free app, the environment in a service. */
export function setProviderKeySource(source: ((kind: ProviderKind) => string | null | undefined) | null): void {
  calls.keys = source;
}

/** Says which provider made this prediction, for as long as a call waits on it. */
export function notePredictionProvider(predictionId: string, provider: ProviderKind): void {
  calls.owners.set(predictionId, provider);
  hold(predictionId);
}

export function forgetPredictionProvider(predictionId: string): void {
  calls.owners.delete(predictionId);
}

/**
 * The next submit under this idempotency key first looks for a prediction it may already have made since `since`. With
 * `send` false it only looks: when there is none, or the provider cannot be asked, it fails (`isNothingSubmitted`)
 * instead of sending.
 */
export function lookBeforeSubmit(idempotencyKey: string, since: IsoTime, send = true): void {
  calls.lookFirst.set(idempotencyKey, { since, send });
}

/** What the next submit under this key will do first, if anything (for tests and diagnostics). */
export function pendingLook(idempotencyKey: string): { since: IsoTime; send: boolean } | undefined {
  return calls.lookFirst.get(idempotencyKey);
}

export function forgetLook(idempotencyKey: string): void {
  calls.lookFirst.delete(idempotencyKey);
}

/** A look-only submit that found no prediction of its own (`lookBeforeSubmit` with `send` false). */
export function isNothingSubmitted(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && (error as { nothingSubmitted?: unknown }).nothingSubmitted === true);
}

function nothingSubmitted(): RiffError {
  return Object.assign(new RiffError("provider_unavailable", "The model did not answer.", "Reshoot in a minute.", { retryable: true }), { nothingSubmitted: true });
}

/** Every client: says which provider made each prediction, routes a prediction to the provider that made it, and looks before a submit is sent again. */
function owned(kind: ProviderKind, client: ProviderClient): ProviderClient {
  const elsewhere = (predictionId: string): { owner: ProviderKind; client: ProviderClient } | null => {
    const owner = calls.owners.get(predictionId);
    if (!owner || owner === kind) return null;
    const key = calls.keys?.(owner) ?? "";
    if (!key && liveProviderAllowed()) throw new RiffError("provider_unavailable", "The model that started this can't be reached right now.", "Try again in a little while.", { retryable: true });
    return { owner, client: createProviderClient({ key, kind: owner }) };
  };
  return {
    ...client,
    submit: async (body, signal) => {
      const look = body.idempotencyKey ? calls.lookFirst.get(body.idempotencyKey) : undefined;
      // A look-only entry is used once; a look-then-send entry stays until a submit gets through.
      if (look && !look.send) calls.lookFirst.delete(body.idempotencyKey!);
      if (look && client.findSubmitted) {
        // A lookup that fails throws: a submit is never sent again blind.
        const found = await client.findSubmitted(body, { since: look.since, skip: calls.held }, signal);
        if (found) {
          calls.lookFirst.delete(body.idempotencyKey!);
          hold(found.id);
          return { ...found, provider: kind };
        }
      }
      if (look && !look.send) throw nothingSubmitted();
      const pred = await client.submit(body, signal);
      if (body.idempotencyKey) calls.lookFirst.delete(body.idempotencyKey);
      hold(pred.id);
      return { ...pred, provider: kind };
    },
    getPrediction: async (predictionId, signal, urls) => {
      const other = elsewhere(predictionId);
      if (other) return { ...(await other.client.getPrediction(predictionId, signal, urls)), provider: other.owner };
      return { ...(await client.getPrediction(predictionId, signal, urls)), provider: kind };
    },
    cancelPrediction: async (predictionId, signal, urls) => {
      const other = elsewhere(predictionId);
      return (other?.client ?? client).cancelPrediction(predictionId, signal, urls);
    },
  };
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
    const created = owned(kind, withRequiredSettings(def?.fake?.() ?? createFixtureProvider(kind)));
    fakes.set(kind, { def, client: created });
    return created;
  }
  const def = providerDescriptor(kind);
  if (!def) throw invalidInput("That provider is not valid.", "Pick a provider from Settings.");
  const fetchFn = opts.fetch ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 20_000;
  const shared = { key: opts.key, fetch: fetchFn, timeoutMs, cache, cacheMs: CACHE_MS, stamp: stamp(`${kind}:${opts.key}`) };
  // Every client sends the settings a model has said it needs.
  return owned(kind, withRequiredSettings(def.create(shared)));
}

// Replicate and Fal are the first, default provider extensions. They are registered here so the app works before any folder is
// read; Settings then reconciles with the extension folders on disk (a removed one is unregistered, a restored one comes back).
registerBundledProvider("replicate");
registerBundledProvider("fal");

export function clearProviderCache(): void {
  cache.clear();
  fakes.clear();
}

/**
 * Forgets every model, schema and price the live clients have read, so the next read asks the provider again (a service
 * switching its active provider). Calls in flight keep their clients.
 */
export function clearProviderReads(): void {
  cache.clear();
}

export function attachSchema(model: CatalogModel, schema: OpenApiSchema, versionId?: string): CatalogModel {
  return {
    ...model,
    schema,
    versionId: versionId ?? model.versionId,
    caps: capabilitiesFromSchema(schema, model.id),
  };
}
