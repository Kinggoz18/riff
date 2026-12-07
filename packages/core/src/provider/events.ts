import type { ProviderKind } from "./models.js";

/**
 * Where a provider tells Riff a request has finished (a webhook), instead of Riff asking every few seconds. A service
 * registers its webhook address per provider (`setProviderWebhook`); an adapter that sends a request with that address
 * says so (`expectProviderEvent`); a verified report wakes the paid call waiting on that request
 * (`announceProviderEvent`), which then reads the result as always, through its own signed-in request. The report carries
 * nothing Riff trusts: it only says "look now". A request sent without a webhook, or one picked up again after a restart,
 * keeps the usual poll. Kept on the process, as the route and the worker load this module in more than one bundle.
 */
type Shared = {
  webhooks: Partial<Record<ProviderKind, string>>;
  /** Riff's prediction id to the provider's own request id, for requests sent with a webhook. */
  expected: Map<string, string>;
  waiters: Map<string, Set<() => void>>;
  /** Reports that came while nothing was waiting (the call was reading the provider), by request id and time. */
  early: Map<string, number>;
};
const KEY = Symbol.for("riff.providerEvents");
const holder = globalThis as typeof globalThis & { [KEY]?: Shared };
const shared: Shared = (holder[KEY] ??= { webhooks: {}, expected: new Map(), waiters: new Map(), early: new Map() });

/** With a webhook, the first look waits this long, then the safety poll runs at this pace; a report wakes it sooner. */
export const WEBHOOK_FIRST_POLL_MS = 10_000;
export const WEBHOOK_SAFETY_POLL_MS = 30_000;
/** A report that came while nothing was waiting still counts for this long, then is forgotten. */
const EARLY_KEEP_MS = 2 * 60 * 1000;
/** The most early reports kept; the oldest go first. */
const EARLY_MAX = 5000;

/** Registers (or clears, with null) the address a provider calls when a request finishes. */
export function setProviderWebhook(kind: ProviderKind, url: string | null): void {
  if (url) shared.webhooks[kind] = url;
  else delete shared.webhooks[kind];
}

/** The address a provider calls when a request finishes, where one is registered. */
export function providerWebhook(kind: ProviderKind): string | null {
  return shared.webhooks[kind] ?? null;
}

/** Says that the provider will report on this prediction, under its own request id. */
export function expectProviderEvent(predictionId: string, requestId: string): void {
  shared.expected.set(predictionId, requestId);
}

/** The provider's request id to wait on for this prediction, or null when the call should poll as usual. */
export function providerEventFor(predictionId: string): string | null {
  return shared.expected.get(predictionId) ?? null;
}

/** Forgets a prediction once its call is done with it. */
export function forgetProviderEvent(predictionId: string): void {
  shared.expected.delete(predictionId);
}

/** Wakes every paid call waiting on this request, or keeps the report briefly for the call about to wait. */
export function announceProviderEvent(requestId: string): void {
  const waiting = shared.waiters.get(requestId);
  if (waiting) {
    shared.waiters.delete(requestId);
    for (const wake of waiting) wake();
    return;
  }
  const now = Date.now();
  for (const [id, at] of shared.early) {
    if (now - at <= EARLY_KEEP_MS && shared.early.size < EARLY_MAX) break;
    shared.early.delete(id);
  }
  shared.early.set(requestId, now);
}

/**
 * Waits `ms`, or less when the provider reports on this request: whichever comes first. `sleep` is the caller's own wait,
 * so tests keep their clock. A report that came just before is used at once. An aborted `signal` still rejects, as
 * `sleep` does.
 */
export async function waitForProviderEvent(requestId: string, ms: number, sleep: (ms: number, signal?: AbortSignal) => Promise<void>, signal?: AbortSignal): Promise<void> {
  const early = shared.early.get(requestId);
  if (early !== undefined) {
    shared.early.delete(requestId);
    if (Date.now() - early <= EARLY_KEEP_MS) return;
  }
  const inner = new AbortController();
  const stop = () => inner.abort();
  signal?.addEventListener("abort", stop, { once: true });
  let woken = false;
  const wake = () => {
    woken = true;
    inner.abort();
  };
  const set = shared.waiters.get(requestId) ?? new Set();
  set.add(wake);
  shared.waiters.set(requestId, set);
  try {
    await sleep(ms, inner.signal);
  } catch (e) {
    if (!woken || signal?.aborted) throw e;
  } finally {
    signal?.removeEventListener("abort", stop);
    const left = shared.waiters.get(requestId);
    left?.delete(wake);
    if (left && left.size === 0) shared.waiters.delete(requestId);
  }
}
