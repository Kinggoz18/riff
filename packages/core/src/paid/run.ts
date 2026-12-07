import { settingLearned } from "../provider/required-settings.js";
import { RiffError, isRiffError } from "../errors.js";
import { usdToMicros } from "../money.js";
import type { Json } from "../json.js";
import type { MicroUsd } from "../types.js";
import { outputUrls, type Prediction, type PredictionUrls } from "../provider/models.js";
import { isLikenessReject, likenessRejectedError, sanitizeProviderText } from "../provider/http.js";
import { nextPollDelay } from "../provider/poll.js";
import type { ModelRole } from "../provider/roles.js";
import { WEBHOOK_FIRST_POLL_MS, WEBHOOK_SAFETY_POLL_MS, forgetProviderEvent, providerEventFor, waitForProviderEvent } from "../provider/events.js";

export type PaidCheckpoint = {
  predictionId: string;
  callId: string | null;
  urls?: PredictionUrls | null;
  requestId?: string | null;
  charged?: boolean;
};

export function readPredictionUrls(raw: unknown): PredictionUrls | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const row = raw as { get?: unknown; cancel?: unknown; result?: unknown };
  const get = typeof row.get === "string" && row.get ? row.get : null;
  const cancel = typeof row.cancel === "string" && row.cancel ? row.cancel : null;
  const result = typeof row.result === "string" && row.result ? row.result : null;
  if (!get && !cancel && !result) return null;
  return { get, cancel, result };
}

export function readPaidCheckpoint(raw: unknown): PaidCheckpoint | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const row = raw as {
    predictionId?: unknown;
    callId?: unknown;
    urls?: unknown;
    requestId?: unknown;
    charged?: unknown;
  };
  const predictionId = typeof row.predictionId === "string" ? row.predictionId : "";
  const requestId = typeof row.requestId === "string" && row.requestId ? row.requestId : null;
  const callId = typeof row.callId === "string" && row.callId ? row.callId : null;
  const charged = row.charged === true;
  const urls = readPredictionUrls(row.urls);
  if (!predictionId && !requestId && !callId) return null;
  return { predictionId, callId, urls, requestId, charged };
}

export type PaidArtifact = {
  key: string;
  bytes: number;
  contentType: string;
};

export type PaidResult = {
  artifacts: PaidArtifact[];
  costMicroUsd: MicroUsd;
  costSource: "reported" | "not_reported";
  predictionId: string;
};

export type PaidLog = {
  actor: "planner" | "runner" | "qa" | "chain" | "user";
  action: string;
  stage?: string;
  detail?: Json;
};

export type PaidCtx = {
  submit: (requestId: string) => Promise<{ id: string; urls?: PredictionUrls | null }>;
  get: (id: string, urls?: PredictionUrls | null, signal?: AbortSignal) => Promise<Prediction>;
  cancel: (id: string, urls?: PredictionUrls | null, signal?: AbortSignal) => Promise<void>;
  streamOutputs: (urls: string[]) => Promise<PaidArtifact[]>;
  reserve: () => Promise<{ id: string }>;
  settle: (callId: string, cost: MicroUsd, predictionId: string) => Promise<void>;
  release: (callId: string) => Promise<void>;
  checkpoint: () => Promise<PaidCheckpoint | null>;
  saveCheckpoint: (cp: PaidCheckpoint) => Promise<void>;
  log: (entry: PaidLog) => Promise<void>;
  now: () => number;
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  timeoutMs: number;
  startedAt: number;
};

const PRE_SUBMIT_BACKOFF = [2_000, 8_000, 20_000];

/**
 * A prediction the provider stopped on its side (an interrupted worker, an internal error, "please retry") says nothing about the
 * inputs, so it is worth one fresh submit. Rejections of the inputs themselves are not matched here.
 */
export function isTransientPredictionFailure(error: string | null | undefined): boolean {
  if (!error) return false;
  return /\binterrupted\b|please retry|try again later|\(code: ?PA\)|internal (server )?error|worker (died|crashed|was lost)|out of memory|cuda error|temporarily unavailable|service unavailable/i.test(error);
}

const TRANSIENT_RETRIES = 1;
/** Forgets a prediction that can no longer be collected, so the next run reserves and submits anew. */
const FRESH_CHECKPOINT: PaidCheckpoint = { predictionId: "", callId: null, urls: null, requestId: null, charged: false };
const CANCEL_MS = 15_000;

function freshSignal(): AbortSignal {
  return AbortSignal.timeout(CANCEL_MS);
}

export async function runPaid(
  args: { jobId: string; projectId: string | null; role: ModelRole; inputs: Json },
  ctx: PaidCtx,
  signal?: AbortSignal,
): Promise<PaidResult> {
  let settingRetried = false;
  for (let retry = 0; ; retry += 1) {
    try {
      return await runPaidOnce(args, ctx, signal);
    } catch (e) {
      // The model refused a setting Riff left at its default, and said what it needs. The client now sends it: the
      // refused call is forgotten (it was not charged) and the call is made once more, under a new reservation.
      if (settingLearned(e) && !settingRetried && !signal?.aborted) {
        settingRetried = true;
        await ctx.saveCheckpoint(FRESH_CHECKPOINT);
        await ctx.log({ actor: "runner", action: "resubmit", detail: { jobId: args.jobId, role: args.role, reason: "required setting", setting: (e as unknown as { setting?: Json }).setting ?? null } });
        continue;
      }
      // The failed prediction's checkpoint was cleared, so this submits again under a new reservation and request id.
      if (!(e instanceof RiffError && e.code === "provider_unavailable" && (e as RiffError & { transient?: boolean }).transient) || retry >= TRANSIENT_RETRIES || signal?.aborted) throw e;
      await ctx.log({ actor: "runner", action: "resubmit", detail: { jobId: args.jobId, role: args.role, reason: e.message } });
    }
  }
}

async function runPaidOnce(
  args: { jobId: string; projectId: string | null; role: ModelRole; inputs: Json },
  ctx: PaidCtx,
  signal?: AbortSignal,
): Promise<PaidResult> {
  const existing = await ctx.checkpoint();
  if (existing?.predictionId) {
    return collect(existing.predictionId, existing.callId, ctx, signal, existing.urls ?? null, {
      charged: existing.charged === true,
      requestId: existing.requestId ?? null,
    });
  }
  let callId = existing?.callId ?? null;
  let requestId = existing?.requestId ?? null;
  if (!callId) {
    const reserved = await ctx.reserve();
    callId = reserved.id;
    requestId = requestId ?? `paid:${reserved.id}`;
    await ctx.saveCheckpoint({ predictionId: "", callId, requestId, urls: null });
  } else if (!requestId) {
    requestId = `paid:${callId}`;
    await ctx.saveCheckpoint({ predictionId: "", callId, requestId, urls: null });
  }
  let predictionId = "";
  let urls: PredictionUrls | null = null;
  try {
    const pred = await submitWithRetry(ctx, signal, requestId);
    predictionId = pred.id;
    urls = pred.urls ?? null;
    await ctx.saveCheckpoint({ predictionId, callId, urls, requestId });
    await ctx.log({ actor: "runner", action: "submitted", detail: { jobId: args.jobId, role: args.role } });
  } catch (e) {
    if (signal?.aborted || isRiffError(e, "cancelled")) {
      if (predictionId) await cancelAndReconcile(predictionId, callId, ctx, urls);
      throw isRiffError(e, "cancelled") ? e : cancelledErr();
    }
    if (e instanceof RiffError && e.retryable) throw e;
    if (callId) await ctx.release(callId);
    throw e;
  }
  return collect(predictionId, callId, ctx, signal, urls, { charged: false, requestId });
}

function canRetrySubmit(error: unknown, attempt: number): boolean {
  if (!(error instanceof RiffError) || !error.retryable || attempt >= PRE_SUBMIT_BACKOFF.length) return false;
  if (error.httpStatus === 429 || error.httpStatus === 503 || error.code === "provider_rate_limited") return true;
  if (error.code === "provider_unavailable" || error.networkCode) return false;
  return true;
}

async function submitWithRetry(ctx: PaidCtx, signal: AbortSignal | undefined, requestId: string): Promise<{ id: string; urls?: PredictionUrls | null }> {
  let last: unknown;
  for (let i = 0; i <= PRE_SUBMIT_BACKOFF.length; i++) {
    if (signal?.aborted) throw cancelledErr();
    try {
      return await ctx.submit(requestId);
    } catch (e) {
      await logProviderFailure(ctx, e, "submit");
      last = e;
      if (!canRetrySubmit(e, i)) throw e;
      const wait = e instanceof RiffError && e.retryAfterSec !== null ? e.retryAfterSec * 1000 : (PRE_SUBMIT_BACKOFF[i] ?? PRE_SUBMIT_BACKOFF[0]!);
      await ctx.sleep(wait, signal);
    }
  }
  throw last instanceof Error ? last : new RiffError("provider_unavailable", "The model did not answer.", "Reshoot in a minute.", { retryable: true });
}

async function collect(
  predictionId: string,
  callId: string | null,
  ctx: PaidCtx,
  signal: AbortSignal | undefined,
  urls: PredictionUrls | null,
  opts: { charged: boolean; requestId: string | null },
): Promise<PaidResult> {
  try {
    return await pollUntilDone(predictionId, callId, ctx, signal, urls, opts);
  } finally {
    forgetProviderEvent(predictionId);
  }
}

async function pollUntilDone(
  predictionId: string,
  callId: string | null,
  ctx: PaidCtx,
  signal: AbortSignal | undefined,
  urls: PredictionUrls | null,
  opts: { charged: boolean; requestId: string | null },
): Promise<PaidResult> {
  // Sent with a webhook: the provider's report wakes the wait, and the poll is only a safety net.
  const eventId = providerEventFor(predictionId);
  let pollIndex = 0;
  let charged = opts.charged;
  for (;;) {
    if (signal?.aborted) {
      await cancelAndReconcile(predictionId, charged ? null : callId, ctx, urls);
      throw cancelledErr();
    }
    if (ctx.now() >= ctx.startedAt + ctx.timeoutMs) {
      await cancelAndReconcile(predictionId, charged ? null : callId, ctx, urls);
      // The prediction is cancelled at the provider, so a retry must not read it back (it would look like the person pressed Stop).
      await ctx.saveCheckpoint(FRESH_CHECKPOINT);
      throw new RiffError("timeout", "The job took too long.", "Reshoot, or try a shorter clip.");
    }
    if (eventId) await waitForProviderEvent(eventId, pollIndex === 0 ? WEBHOOK_FIRST_POLL_MS : WEBHOOK_SAFETY_POLL_MS, ctx.sleep, signal);
    else await ctx.sleep(nextPollDelay(pollIndex), signal);
    pollIndex += 1;
    let pred;
    try {
      pred = await ctx.get(predictionId, urls, signal);
    } catch (e) {
      await logProviderFailure(ctx, e, "poll");
      if (e instanceof RiffError && !e.retryable && callId && !charged) await ctx.release(callId);
      throw e;
    }
    if (pred.status === "starting" || pred.status === "processing") continue;
    if (pred.status === "canceled") {
      if (callId && !charged) await reconcileCost(predictionId, callId, ctx, urls, pred);
      if (signal?.aborted) throw cancelledErr();
      // Cancelled at the provider, not by the person (an earlier attempt's time limit, or the provider itself): start again fresh.
      await ctx.saveCheckpoint(FRESH_CHECKPOINT);
      throw Object.assign(new RiffError("provider_unavailable", "The model stopped partway through on its side.", "Riff tried again. Wait a minute, then try once more.", { retryable: true }), { transient: true });
    }
    if (pred.status === "failed") {
      if (callId && !charged) await reconcileCost(predictionId, callId, ctx, urls, pred);
      if (isLikenessReject({ error: pred.error })) throw likenessRejectedError(pred.error ? sanitizeProviderText(pred.error) : null);
      if (isTransientPredictionFailure(pred.error)) {
        // Forget the failed prediction so the next submit (here, or the job's own retry) starts fresh instead of re-reading it.
        await ctx.saveCheckpoint(FRESH_CHECKPOINT);
        const err = new RiffError("provider_unavailable", "The model stopped partway through on its side.", "Riff tried again. Wait a minute, then try once more.", { retryable: true });
        throw Object.assign(err, { transient: true });
      }
      const msg = pred.error ? sanitizeProviderText(pred.error) : "The model did not accept that request.";
      throw new RiffError("provider_rejected", msg || "The model did not accept that request.", "Edit the inputs and start a new job.");
    }
    if (pred.status === "succeeded") {
      const reported = pred.costUsd !== null ? usdToMicros(pred.costUsd) : null;
      const costMicroUsd = reported ?? 0;
      const costSource = reported !== null ? "reported" : "not_reported";
      if (callId && !charged) {
        await ctx.settle(callId, costMicroUsd, predictionId);
        charged = true;
        await ctx.saveCheckpoint({
          predictionId,
          callId,
          urls,
          requestId: opts.requestId,
          charged: true,
        });
      }
      try {
        const artifacts = await ctx.streamOutputs(outputUrls(pred.output));
        await ctx.log({ actor: "runner", action: "settled", detail: { predictionId, costSource } });
        return { artifacts, costMicroUsd, costSource, predictionId };
      } catch (e) {
        if (e instanceof RiffError) throw e;
        throw new RiffError("storage_unavailable", "The file could not be saved.", "Try again.", { retryable: true, cause: e });
      }
    }
  }
}

async function cancelAndReconcile(
  predictionId: string,
  callId: string | null,
  ctx: PaidCtx,
  urls: PredictionUrls | null,
): Promise<void> {
  const fresh = freshSignal();
  await ctx.cancel(predictionId, urls, fresh).catch(() => undefined);
  if (!callId) return;
  try {
    const pred = await ctx.get(predictionId, urls, fresh);
    await reconcileCost(predictionId, callId, ctx, urls, pred);
  } catch {
    await ctx.release(callId);
  }
}

async function reconcileCost(
  predictionId: string,
  callId: string,
  ctx: PaidCtx,
  _urls: PredictionUrls | null,
  pred: Prediction,
): Promise<void> {
  if (pred.costUsd !== null) {
    await ctx.settle(callId, usdToMicros(pred.costUsd), predictionId);
    return;
  }
  await ctx.release(callId);
}

function cancelledErr(): RiffError {
  return new RiffError("cancelled", "This job was cancelled.", "Start a new one if you still want it.");
}


async function logProviderFailure(ctx: PaidCtx, error: unknown, operation: string): Promise<void> {
  if (!(error instanceof RiffError) || (!error.networkCode && !error.httpStatus)) return;
  await ctx.log({ actor: "runner", action: "provider-error", detail: { operation, code: error.code, ...(error.networkCode ? { networkCode: error.networkCode } : {}), ...(error.httpStatus ? { httpStatus: error.httpStatus } : {}) } });
}
