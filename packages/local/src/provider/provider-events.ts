import { createHash, createPublicKey, verify, type KeyObject } from "node:crypto";
import { announceProviderEvent } from "@riff/core";

/** Fal publishes the keys its webhooks are signed with here (Ed25519, JSON Web Keys). */
export const FAL_WEBHOOK_KEYS_URL = "https://rest.fal.ai/.well-known/jwks.json";
/** Fal asks that its keys be kept no longer than a day. */
const KEYS_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** A report whose signed time is further than this from now is refused, so an old one cannot be sent again. */
const REPORT_WINDOW_SEC = 5 * 60;
/** When no key matches, the keys are fetched again at most this often, in case Fal has just changed them. */
const REFETCH_GAP_MS = 10 * 60 * 1000;
const FETCH_TIMEOUT_MS = 10_000;
/** A report is a status and a short result; anything far larger is not one. */
export const PROVIDER_EVENT_MAX_BYTES = 1024 * 1024;

type Headers = { get(name: string): string | null };

export type ProviderEvents = {
  /**
   * A provider's report, exactly as it came. Answers 404 for a provider that sends none, 401 when the signature does not
   * check out, and 200 once the call waiting on that request has been woken (or nothing was waiting).
   */
  receive(provider: string, body: Uint8Array, headers: Headers): Promise<{ status: number }>;
};

/** Reads Fal's signing keys, kept for at most a day. */
export function falWebhookKeys(opts: { fetch?: typeof fetch; now?: () => number } = {}) {
  const fetchFn = opts.fetch ?? fetch;
  const now = opts.now ?? Date.now;
  let keys: KeyObject[] = [];
  let at = 0;
  async function load(): Promise<KeyObject[]> {
    const res = await fetchFn(FAL_WEBHOOK_KEYS_URL, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`keys ${res.status}`);
    const body = (await res.json()) as { keys?: unknown };
    const found: KeyObject[] = [];
    for (const key of Array.isArray(body.keys) ? body.keys : []) {
      const x = key && typeof key === "object" ? (key as { x?: unknown }).x : null;
      if (typeof x !== "string" || x.length === 0) continue;
      try {
        found.push(createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x }, format: "jwk" }));
      } catch {
        // A key Node cannot read is skipped; the others still check reports.
      }
    }
    keys = found;
    at = now();
    return keys;
  }
  return {
    /** The keys to check with; `fresh` fetches them again when the ones kept are older than the refetch gap. */
    async get(fresh = false): Promise<KeyObject[]> {
      const age = now() - at;
      if (keys.length === 0 || age > KEYS_MAX_AGE_MS || (fresh && age > REFETCH_GAP_MS)) return load();
      return keys;
    },
  };
}

/**
 * Checks a Fal webhook: the request id, Fal user id, time and a hash of the body, one per line, signed with one of Fal's
 * keys. Returns the request id the report is about, or null when anything is missing, stale or does not verify.
 */
export async function verifyFalWebhook(
  body: Uint8Array,
  headers: Headers,
  keys: { get(fresh?: boolean): Promise<KeyObject[]> },
  nowMs: number = Date.now(),
): Promise<string | null> {
  const requestId = headers.get("x-fal-webhook-request-id")?.trim() ?? "";
  const userId = headers.get("x-fal-webhook-user-id")?.trim() ?? "";
  const timestamp = headers.get("x-fal-webhook-timestamp")?.trim() ?? "";
  const signatureHex = headers.get("x-fal-webhook-signature")?.trim() ?? "";
  if (!requestId || !userId || !/^\d{1,12}$/.test(timestamp) || !/^[0-9a-f]{128}$/i.test(signatureHex)) return null;
  if (Math.abs(nowMs / 1000 - Number(timestamp)) > REPORT_WINDOW_SEC) return null;
  const message = Buffer.from([requestId, userId, timestamp, createHash("sha256").update(body).digest("hex")].join("\n"), "utf8");
  const signature = Buffer.from(signatureHex, "hex");
  const matches = (list: KeyObject[]) => list.some((key) => verify(null, message, key, signature));
  if (matches(await keys.get())) return requestId;
  // Fal may have just changed its keys: look once more, no more often than the refetch gap allows.
  return matches(await keys.get(true)) ? requestId : null;
}

/**
 * Provider reports for a service that takes them (`deployment.providerEvents` is "webhook"). A verified report wakes the
 * call waiting on that request through `announce`: in this process by default, or across processes where the worker runs
 * apart (the service passes its own). The report itself is never trusted for a result: the woken call reads the result
 * from the provider with its own key, so a report sent twice, late or for a finished request changes nothing.
 */
export function providerEvents(opts: { announce?: (requestId: string) => Promise<void> | void; fetch?: typeof fetch; now?: () => number } = {}): ProviderEvents {
  const now = opts.now ?? Date.now;
  const announce = opts.announce ?? announceProviderEvent;
  const falKeys = falWebhookKeys({ fetch: opts.fetch, now });
  return {
    async receive(provider, body, headers) {
      if (provider !== "fal") return { status: 404 };
      if (body.byteLength > PROVIDER_EVENT_MAX_BYTES) return { status: 413 };
      let requestId: string | null;
      try {
        requestId = await verifyFalWebhook(body, headers, falKeys, now());
      } catch {
        // Fal's keys could not be read: Fal sends the report again later, and the safety poll covers it meanwhile.
        return { status: 503 };
      }
      if (!requestId) return { status: 401 };
      await announce(requestId);
      return { status: 200 };
    },
  };
}
