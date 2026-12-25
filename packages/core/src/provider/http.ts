import { RiffError } from "../errors.js";
import { refuseLiveFetch } from "./live-mode.js";
import { runningProviderNames } from "./model-label.js";
import { PROVIDER_KINDS, providerLabel } from "./models.js";

export const PROVIDER_BASE = "https://api.replicate.com/v1";

export function mapHttpStatus(status: number, retryAfter: string | null): RiffError {
  const retryAfterSec = retryAfter && /^\d+$/.test(retryAfter.trim()) ? Number(retryAfter.trim()) : null;
  if (status === 401) return new RiffError("provider_auth", "The key was rejected.", "Check the key in Settings and test again.");
  if (status === 402 && retryAfterSec !== null) {
    return new RiffError("provider_rate_limited", "The key is busy with other requests.", "Wait a moment, then reshoot.", { retryable: true, retryAfterSec });
  }
  if (status === 402) return new RiffError("provider_credits", "This key has no credits left.", "Add credits, then reshoot.");
  if (status === 400 || status === 403 || status === 422) {
    return new RiffError("provider_rejected", "The model did not accept that request.", "Change the prompt or pick a model that supports these settings.");
  }
  if (status === 408) return new RiffError("timeout", "The model took too long to answer.", "Reshoot.", { retryable: true });
  if (status === 429 || status === 503) {
    return new RiffError("provider_rate_limited", "The model is busy.", "Wait a moment, then reshoot.", { retryable: true, retryAfterSec, httpStatus: status });
  }
  // Kept retryable (a poll can 404 for a moment), but carrying its status so it is logged and `modelGone` can see it.
  if (status === 404) return new RiffError("provider_unavailable", "The model did not answer.", "Reshoot in a minute.", { retryable: true, httpStatus: 404 });
  // A model the provider has retired ("no longer available") never comes back: say so, so another can be chosen.
  if (status === 410) return new RiffError("provider_unavailable", "This model is no longer offered.", "Choose another model for this job.", { retryable: false, httpStatus: 410 });
  return new RiffError("provider_unavailable", "The model did not answer.", "Reshoot in a minute.", { retryable: true, httpStatus: status });
}

const SAFE_NETWORK_CODES = new Set(["ENOTFOUND", "EAI_AGAIN", "ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EHOSTUNREACH", "ENETUNREACH", "EPIPE", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_SOCKET", "CERT_HAS_EXPIRED", "CERT_NOT_YET_VALID", "DEPTH_ZERO_SELF_SIGNED_CERT", "SELF_SIGNED_CERT_IN_CHAIN", "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "ERR_TLS_CERT_ALTNAME_INVALID", "ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR"]);

export function modelNetworkError(error: unknown): RiffError {
  let current = error;
  let code = "NETWORK_ERROR";
  for (let depth = 0; depth < 4 && current && typeof current === "object"; depth++) {
    const row = current as { code?: unknown; cause?: unknown; name?: unknown };
    if (typeof row.code === "string" && SAFE_NETWORK_CODES.has(row.code)) { code = row.code; break; }
    if (row.name === "TimeoutError" || row.name === "AbortError") code = "ETIMEDOUT";
    current = row.cause;
  }
  return new RiffError("provider_unavailable", "Could not reach the model.", "Check your connection, then reshoot.", { retryable: true, networkCode: code });
}

export function sanitizeProviderText(raw: string): string {
  const stripped = raw.replace(/https?:\/\/\S+/gi, "").replace(/\s+/g, " ").trim().slice(0, 280);
  // Where the service chooses the providers, people never see one named: a line that names one is dropped, and the
  // caller's own plain sentence stands in.
  return runningProviderNames().providerNames === "hidden" && namesProvider(stripped) ? "" : stripped;
}

/**
 * A finished run whose files are already gone at the provider (Replicate deletes them an hour after a run). The provider
 * billed it all the same, so the job fails, the person is refunded, and the cost is logged as the service's own.
 */
export function outputGoneError(): RiffError {
  return Object.assign(new RiffError("provider_unavailable", "The result was no longer available to save.", "Make it again.", { retryable: false }), { outputGone: true });
}

export function isOutputGone(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && (error as { outputGone?: unknown }).outputGone === true);
}

/** A provider's name or one of its hosts (`replicate.delivery`, `fal.media`), for every provider Riff knows. */
export function namesProvider(text: string): boolean {
  const lower = text.toLowerCase();
  for (const kind of PROVIDER_KINDS) {
    const words = [kind, providerLabel(kind).toLowerCase()].map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    if (words.some((word) => new RegExp(`(?:^|[^a-z0-9])${word}(?:[^a-z0-9]|$)`).test(lower))) return true;
  }
  return /\bfal-ai\b|\br8_[a-z0-9]/i.test(lower);
}

function rec(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

/** One safe line from a 400/422 body. URLs stripped. Empty when there is nothing usable. */
export function providerRejectDetail(raw: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    const plain = sanitizeProviderText(raw);
    return plain.length > 0 ? plain : null;
  }
  const row = rec(parsed);
  const detail = row?.detail ?? row?.error ?? row?.message ?? parsed;
  const texts: string[] = [];
  const take = (value: unknown) => {
    if (typeof value === "string") {
      const text = sanitizeProviderText(value);
      if (text) texts.push(text);
      return;
    }
    const item = rec(value);
    if (!item) return;
    const msg = item.msg ?? item.message ?? item.detail;
    if (typeof msg === "string") {
      const text = sanitizeProviderText(msg);
      if (text) texts.push(text);
    }
  };
  if (Array.isArray(detail)) for (const item of detail) take(item);
  else take(detail);
  return texts[0] ?? null;
}

/**
 * A model's own safety check refusing the request or its result, in the words providers use when a run fails that way
 * (Replicate's "NSFW content detected", "flagged as sensitive", a blocked prompt). It is the same refusal as Fal's
 * `content_policy`, so it is handled the same way: another model may take the request.
 */
const SAFETY_REFUSAL = /\bnsfw\b(?!_)|flagged (?:as|by|for)\b|sensitive (?:content|image|output|material)|safety (?:filter|check|checker|system|policy|guidelines)\b|content (?:policy|moderation|filter)\b|\bmoderat(?:ed|ion)\b|prompt (?:was )?blocked|blocked (?:by|due to) (?:our|the|a) |unsafe content|violat(?:es|ed|ion of) (?:our |the )?(?:content |usage |safety )?(?:policy|policies|guidelines)/;

export function isSafetyRefusal(text: string | null | undefined): boolean {
  return Boolean(text) && SAFETY_REFUSAL.test(text!.toLowerCase());
}

export function isLikenessReject(opts: { status?: number; body?: string; error?: string | null; detail?: string | null }): boolean {
  const text = `${opts.body ?? ""} ${opts.error ?? ""} ${opts.detail ?? ""}`.toLowerCase();
  if (/\be005\b/.test(text)) return true;
  // A model that refuses a known character as copyrighted is rejected the same way: another model may take it.
  if (/copyright/.test(text)) return true;
  const policy = /content_policy|model_moderated/.test(text);
  const likeness = /likeness|real people|real person/.test(text);
  const image = /image|frontal_image/.test(text) || likeness;
  if (opts.status === 422 && policy) return true;
  if (opts.status === 422 && likeness && image) return true;
  if (policy && likeness) return true;
  if (isSafetyRefusal(text)) return true;
  return false;
}

/** What a refusal of the request itself says, whoever is in it. A refusal of a face or a known character says so instead. */
export const SAFETY_REFUSED = "This model's safety check refused this request.";

export function likenessRejectedError(detail?: string | null): RiffError {
  const likeness = detail && /likeness|real people|real person|real-looking face|copyright/i.test(detail) ? sanitizeProviderText(detail) : "";
  const fallback = !likeness && isSafetyRefusal(detail) ? SAFETY_REFUSED : "This model rejected a real-looking face.";
  return new RiffError("likeness_rejected", likeness || fallback, "Try a different model, or edit the inputs.");
}

export async function jsonRequest(opts: {
  method: "GET" | "POST" | "PUT";
  url: string;
  headers: Record<string, string>;
  timeoutMs: number;
  fetch: typeof fetch;
  signal?: AbortSignal;
  body?: unknown;
}): Promise<unknown> {
  refuseLiveFetch(opts.fetch, opts.url);
  const timeout = AbortSignal.timeout(opts.timeoutMs);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
  const headers: Record<string, string> = { Accept: "application/json", ...opts.headers };
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  let res: Response;
  try {
    res = await opts.fetch(opts.url, {
      method: opts.method,
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      signal,
    });
  } catch (e) {
    if (opts.signal?.aborted) {
      throw new RiffError("cancelled", "This job was cancelled.", "Start a new one if you still want it.");
    }
    throw modelNetworkError(e);
  }
  if (!res.ok) {
    const retryAfter = res.headers.get("Retry-After");
    let body = "";
    try {
      body = await res.text();
    } catch {
      /* empty */
    }
    const mapped = mapHttpStatus(res.status, retryAfter);
    if (res.status === 400 || res.status === 403 || res.status === 422) {
      const detail = providerRejectDetail(body);
      if (isLikenessReject({ status: res.status, body, detail })) throw likenessRejectedError(detail);
      if (detail) throw new RiffError(mapped.code, detail, mapped.hint);
    }
    throw mapped;
  }
  if (res.status === 204) return null;
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new RiffError("provider_unavailable", "The model did not answer.", "Reshoot in a minute.", { retryable: true });
  }
}

export async function providerRequest(opts: {
  method: "GET" | "POST";
  path: string;
  key: string;
  timeoutMs: number;
  fetch: typeof fetch;
  signal?: AbortSignal;
  body?: unknown;
  extraHeaders?: Record<string, string>;
}): Promise<unknown> {
  return jsonRequest({
    method: opts.method,
    url: `${PROVIDER_BASE}${opts.path}`,
    headers: { Authorization: `Bearer ${opts.key}`, ...opts.extraHeaders },
    timeoutMs: opts.timeoutMs,
    fetch: opts.fetch,
    signal: opts.signal,
    body: opts.body,
  });
}
