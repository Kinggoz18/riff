import { RiffError } from "../errors.js";

export type ProviderEnv = {
  NODE_ENV?: string;
  RIFF_E2E?: string;
  RIFF_FAKE_PROVIDER?: string;
  VITEST?: string;
};

function readEnv(): ProviderEnv {
  const g = globalThis as { process?: { env?: ProviderEnv } };
  return g.process?.env ?? {};
}

/** Live HTTP to a provider is allowed only under `npm start` (NODE_ENV=production, not e2e). */
export function liveProviderAllowed(env: ProviderEnv = readEnv()): boolean {
  if (env.RIFF_E2E === "1") return false;
  if (env.RIFF_FAKE_PROVIDER === "1") return false;
  if (env.VITEST === "true") return false;
  if (env.NODE_ENV === "test" || env.NODE_ENV === "development") return false;
  return env.NODE_ENV === "production";
}

/** Paid generate needs a bucket only when live provider calls are on. Fake mode can use local disk. */
export function paidWorkNeedsBucket(storageKind: "local" | "s3", env: ProviderEnv = readEnv()): boolean {
  return liveProviderAllowed(env) && storageKind === "local";
}

const PROVIDER_HOSTS = ["replicate.com", "api.replicate.com", "api.fal.ai", "queue.fal.run", "fal.ai"];

export function isProviderHost(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return PROVIDER_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
  } catch {
    return false;
  }
}

export function refuseLiveFetch(fetchFn: typeof fetch, url?: string): void {
  if (liveProviderAllowed()) return;
  if (url && !isProviderHost(url)) return;
  const real = typeof globalThis.fetch === "function" && fetchFn === globalThis.fetch;
  if (!real) return;
  throw new RiffError(
    "provider_unavailable",
    "Live provider calls are off in this mode.",
    "Run npm start with a saved key.",
  );
}
