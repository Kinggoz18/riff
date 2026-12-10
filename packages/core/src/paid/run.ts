import { settingLearned } from "../provider/required-settings.js";
import { RiffError, isRiffError } from "../errors.js";
import { iso } from "../clock.js";
import { usdToMicros } from "../money.js";
import type { Json } from "../json.js";
import type { BilledCost, IsoTime, MicroUsd } from "../types.js";
import { outputUrls, type CostBasis, type Prediction, type PredictionMetrics, type PredictionUrls, type ProviderKind } from "../provider/models.js";
import { isLikenessReject, isOutputGone, likenessRejectedError, outputGoneError, sanitizeProviderText } from "../provider/http.js";
import { nextPollDelay } from "../provider/poll.js";
import type { ModelRole } from "../provider/roles.js";
import { WEBHOOK_FIRST_POLL_MS, WEBHOOK_SAFETY_POLL_MS, forgetProviderEvent, providerEventFor, waitForProviderEvent } from "../provider/events.js";
import { forgetLook, forgetPredictionProvider, isNothingSubmitted, lookBeforeSubmit, notePredictionProvider } from "../provider/client.js";
import type { MadeUnits } from "../usage/computed.js";

export type PaidCheckpoint = {
  predictionId: string;
  callId: string | null;
  urls?: PredictionUrls | null;
  requestId?: string | null;
  charged?: boolean;
  /** The provider that made the prediction, so a call picked up again asks that provider, whichever is active now. */
  provider?: ProviderKind | null;
  /**
   * When a submit was last sent with no prediction known yet. A call picked up again with this set may already have a
   * prediction whose answer was lost: it looks for it before sending again.
   */
  submittedAt?: IsoTime | null;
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
    provider?: unknown;
    submittedAt?: unknown;
  };
  const predictionId = typeof row.predictionId === "string" ? row.predictionId : "";
  const requestId = typeof row.requestId === "string" && row.requestId ? row.requestId : null;
  const callId = typeof row.callId === "string" && row.callId ? row.callId : null;
  const charged = row.charged === true;
  const urls = readPredictionUrls(row.urls);
  const provider = typeof row.provider === "string" && row.provider ? row.provider : null;
  const submittedAt = typeof row.submittedAt === "string" && Number.isFinite(Date.parse(row.submittedAt)) ? row.submittedAt : null;
  if (!predictionId && !requestId && !callId) return null;
  return { predictionId, callId, urls, requestId, charged, ...(provider ? { provider } : {}), ...(submittedAt ? { submittedAt } : {}) };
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
  /** The provider that ran the call, where its client said. */
  provider?: ProviderKind;
  /** How a provider that sends no bill charges the call (see `CostBasis`); absent where its bill says. */
  basis?: CostBasis;
  /** What the provider measured on the run. */
  metrics?: PredictionMetrics | null;
  /** What the run cost by the provider's own figures, where its adapter could work that out (a GPU-time run). */
  billed?: BilledCost | null;
  /** What the run made, as Riff measured it: seconds of the stored files, outputs returned. */
  made?: MadeUnits;
  /** The input the call sent, and the output it got back (a language model's text). */
  inputs?: Json;
  output?: unknown;
};

export type PaidLog = {
  actor: "planner" | "runner" | "qa" | "chain" | "user";
  action: string;
  stage?: string;
  detail?: Json;
};

export type PaidCtx = {
  submit: (requestId: string) => Promise<{ id: string; urls?: PredictionUrls | null; provider?: ProviderKind }>;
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

/**
 * Measures the stored outputs of a call: the seconds of video or sound in them all, and the frame of the first video (its
 * short side in pixels, and its frames a second). Set once by the runtime.
 */
export type PaidOutputMeasure = (artifacts: PaidArtifact[]) => Promise<{ seconds: number | null; height?: number | null; fps?: number | null }>;
const MEASURE = Symbol.for("riff.paidOutputMeasure");
const measureHolder = globalThis as typeof globalThis & { [MEASURE]?: PaidOutputMeasure | null };

/**
 * How the runtime measures what a call made, for a provider whose cost Riff works out from it (`computedCharge`). Only
 * read where the provider's own metrics do not already count it.
 */
export function setPaidOutputMeasure(measure: PaidOutputMeasure | null): void {
  measureHolder[MEASURE] = measure;
}

const PRE_SUBMIT_BACKOFF = [2_000, 8_000, 20_000];
/** A submit sent this long before the provider's clock may still be dated earlier there; a lookup reaches back this far. */
const SUBMIT_CLOCK_MARGIN_MS = 3_000;
/** A status the adapter does not know, answered this many times in a row, ends the call. */
export const UNKNOWN_STATUS_POLLS = 6;
/**
 * A run the provider has started is never cancelled by Riff: a provider may bill a cancelled run, so once it runs it is
 * waited for. Past the job's time it gets this long more, about the longest a provider lets one run (Replicate: 30 minutes).
 */
export const RUNNING_GRACE_MS = 30 * 60_000;
const stillRunning = () => new RiffError("provider_unavailable", "The model is still working on this.", "Riff picks it up again in a moment.", { retryable: true });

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
      // The failed prediction's checkpoint was cleared, so this submits again under a new reservation and request id. The
      // new submit follows the same rule as any: a send whose answer is lost is looked for, never sent again blind.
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
    // Picked up again: the provider that made the prediction is asked about it, whichever provider is active now.
    if (existing.provider) notePredictionProvider(existing.predictionId, existing.provider);
    return collect(existing.predictionId, existing.callId, ctx, signal, existing.urls ?? null, {
      charged: existing.charged === true,
      requestId: existing.requestId ?? null,
      provider: existing.provider ?? null,
      inputs: args.inputs,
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
  // A submit sent before a restart may have reached the provider with its answer lost. Where the provider does not honour
  // the idempotency key (Replicate), the prediction it made is looked for first, and the submit is sent only if there is none.
  if (existing?.submittedAt) lookBeforeSubmit(requestId, iso(Date.parse(existing.submittedAt) - SUBMIT_CLOCK_MARGIN_MS));
  let predictionId = "";
  let urls: PredictionUrls | null = null;
  let provider: ProviderKind | null = null;
  try {
    const submittedAt = iso(ctx.now());
    await ctx.saveCheckpoint({ predictionId: "", callId, requestId, urls: null, submittedAt });
    const pred = await submitWithRetry(ctx, signal, requestId, submittedAt);
    predictionId = pred.id;
    urls = pred.urls ?? null;
    provider = pred.provider ?? null;
    await ctx.saveCheckpoint({ predictionId, callId, urls, requestId, ...(provider ? { provider } : {}) });
    await ctx.log({ actor: "runner", action: "submitted", detail: { jobId: args.jobId, role: args.role } });
  } catch (e) {
    if (signal?.aborted || isRiffError(e, "cancelled")) {
      // Stopped in the moment of submitting: the run has not been seen to start, so it is cancelled.
      if (predictionId) await cancelAndReconcile(predictionId, callId, ctx, urls);
      throw isRiffError(e, "cancelled") ? e : cancelledErr();
    }
    if (e instanceof RiffError && e.retryable) throw e;
    if (callId) await ctx.release(callId);
    throw e;
  }
  return collect(predictionId, callId, ctx, signal, urls, { charged: false, requestId, provider, inputs: args.inputs });
}

/**
 * Whether a failed submit was clearly refused, so nothing was made at the provider: a refusal of the request itself (a
 * 4xx), or "busy" (429, 503). Anything else (no answer, a timeout, a server error, an answer that could not be read) may
 * have made a prediction whose answer was lost.
 */
function clearlyRefused(error: unknown): boolean {
  if (!(error instanceof RiffError)) return false;
  if (error.networkCode || error.code === "timeout") return false;
  if (error.httpStatus !== undefined) return error.httpStatus === 503 || (error.httpStatus >= 400 && error.httpStatus < 500);
  return error.code !== "provider_unavailable" && error.code !== "internal" && error.code !== "storage_unavailable";
}

/** A submit refused only because the provider is busy: it made nothing, so it is sent again after a wait. */
function canRetrySubmit(error: unknown, attempt: number): boolean {
  if (!(error instanceof RiffError) || !error.retryable || attempt >= PRE_SUBMIT_BACKOFF.length) return false;
  return error.httpStatus === 429 || error.httpStatus === 503 || error.code === "provider_rate_limited";
}

async function submitWithRetry(ctx: PaidCtx, signal: AbortSignal | undefined, requestId: string, submittedAt: IsoTime): Promise<{ id: string; urls?: PredictionUrls | null; provider?: ProviderKind }> {
  let last: unknown;
  for (let i = 0; i <= PRE_SUBMIT_BACKOFF.length; i++) {
    if (signal?.aborted) throw cancelledErr();
    try {
      return await ctx.submit(requestId);
    } catch (e) {
      await logProviderFailure(ctx, e, "submit");
      last = e;
      if (canRetrySubmit(e, i)) {
        const wait = e instanceof RiffError && e.retryAfterSec !== null ? e.retryAfterSec * 1000 : (PRE_SUBMIT_BACKOFF[i] ?? PRE_SUBMIT_BACKOFF[0]!);
        await ctx.sleep(wait, signal);
        continue;
      }
      if (clearlyRefused(e) || isRiffError(e, "cancelled") || signal?.aborted) throw e;
      // The answer was lost: the prediction may exist. Look for it once, after a moment, and never send it again here.
      // Where it is not found (or the provider cannot be asked) the first failure stands; a retry of the job looks again.
      await ctx.sleep(PRE_SUBMIT_BACKOFF[0]!, signal);
      lookBeforeSubmit(requestId, iso(Date.parse(submittedAt) - SUBMIT_CLOCK_MARGIN_MS), false);
      try {
        const found = await ctx.submit(requestId);
        await ctx.log({ actor: "runner", action: "submit-found", detail: { requestId } });
        return found;
      } catch (look) {
        if (!isNothingSubmitted(look)) await logProviderFailure(ctx, look, "submit-lookup");
        throw e;
      } finally {
        forgetLook(requestId);
      }
    }
  }
  throw last instanceof Error ? last : new RiffError("provider_unavailable", "The model did not answer.", "Reshoot in a minute.", { retryable: true });
}

type CollectOpts = { charged: boolean; requestId: string | null; provider: ProviderKind | null; inputs: Json };

async function collect(
  predictionId: string,
  callId: string | null,
  ctx: PaidCtx,
  signal: AbortSignal | undefined,
  urls: PredictionUrls | null,
  opts: CollectOpts,
): Promise<PaidResult> {
  try {
    return await pollUntilDone(predictionId, callId, ctx, signal, urls, opts);
  } finally {
    forgetProviderEvent(predictionId);
    forgetPredictionProvider(predictionId);
  }
}

/**
 * What a finished run made, measured where the provider's own counts do not price it (`metered`): the seconds of every
 * output it returned (a call that returns several, such as sound samples, has each billed, though only the first may be
 * kept, so the seconds kept stand for each), and the frame of the stored video.
 */
async function measureMade(pred: Prediction, artifacts: PaidArtifact[]): Promise<MadeUnits> {
  const outputs = outputUrls(pred.output).length;
  const counted = Object.keys(pred.metrics?.counts ?? {}).some((key) => /output_duration_seconds$/.test(key));
  const media = artifacts.filter((a) => /^(?:video|audio)\//i.test(a.contentType));
  const measure = measureHolder[MEASURE];
  if ((pred.metered ?? counted) || !media.length || !measure) return { outputs, seconds: null };
  try {
    const got = await measure(media);
    const each = got.seconds === null ? null : got.seconds / media.length;
    const seconds = each === null ? null : Math.round(each * Math.max(media.length, outputs) * 100) / 100;
    return { outputs, seconds, height: got.height ?? null, fps: got.fps ?? null };
  } catch {
    // An output that cannot be measured leaves the call at its listed estimate.
    return { outputs, seconds: null };
  }
}

async function pollUntilDone(
  predictionId: string,
  callId: string | null,
  ctx: PaidCtx,
  signal: AbortSignal | undefined,
  urls: PredictionUrls | null,
  opts: CollectOpts,
): Promise<PaidResult> {
  // Sent with a webhook: the provider's report wakes the wait, and the poll is only a safety net.
  const eventId = providerEventFor(predictionId);
  let pollIndex = 0;
  let unknown = 0;
  let charged = opts.charged;
  // Whether the provider has started the run. A started run is never cancelled by Riff (see RUNNING_GRACE_MS).
  let running = false;
  for (;;) {
    if (signal?.aborted) {
      if (running) {
        // Stopped from Riff's side (the worker stopping, or the job's own time): the run goes on at the provider, and its
        // prediction stays on the checkpoint, so the job's next attempt reads its result instead of paying for a new one.
        await ctx.log({ actor: "runner", action: "left-running", detail: { predictionId, reason: "stopped" } });
        throw stillRunning();
      }
      await cancelAndReconcile(predictionId, charged ? null : callId, ctx, urls);
      throw cancelledErr();
    }
    if (ctx.now() >= ctx.startedAt + ctx.timeoutMs) {
      if (running && ctx.now() < ctx.startedAt + ctx.timeoutMs + RUNNING_GRACE_MS) {
        // Started, so it is waited for rather than cancelled.
      } else if (running) {
        await ctx.log({ actor: "runner", action: "left-running", detail: { predictionId, reason: "time" } });
        throw new RiffError("timeout", "The model is taking much longer than usual.", "Riff checks it again in a moment.", { retryable: true });
      } else {
        await cancelAndReconcile(predictionId, charged ? null : callId, ctx, urls);
        // The prediction never started and is cancelled at the provider, so a retry submits fresh instead of reading it back.
        await ctx.saveCheckpoint(FRESH_CHECKPOINT);
        throw new RiffError("timeout", "The job took too long.", "Reshoot, or try a shorter clip.");
      }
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
    if (pred.status === "starting" || pred.status === "processing") {
      if (pred.status === "processing") running = true;
      unknown = 0;
      continue;
    }
    if (pred.status === "unknown") {
      // A status the adapter does not know may be a run under way, so it is never cancelled: it is logged once and waited
      // for, like a running one, until it ends or the job's time (and the grace for started runs) is up.
      unknown += 1;
      running = true;
      if (unknown === UNKNOWN_STATUS_POLLS) await ctx.log({ actor: "runner", action: "unknown-status", detail: { predictionId, status: pred.rawStatus ?? null } });
      continue;
    }
    if (pred.status === "aborted") {
      // The provider gave up before the run started: nothing ran and nothing is billed. Worth one fresh submit.
      if (callId && !charged) await ctx.release(callId);
      await ctx.saveCheckpoint(FRESH_CHECKPOINT);
      throw Object.assign(new RiffError("provider_unavailable", "The model did not start in time on its side.", "Riff tried again. Wait a minute, then try once more.", { retryable: true }), { transient: true });
    }
    if (pred.status === "canceled") {
      if (callId && !charged) await reconcileCost(predictionId, callId, ctx, urls, pred);
      if (signal?.aborted) throw cancelledErr();
      // Cancelled at the provider, not by the person (an earlier attempt's time limit, or the provider itself): start again fresh.
      await ctx.saveCheckpoint(FRESH_CHECKPOINT);
      throw Object.assign(new RiffError("provider_unavailable", "The model stopped partway through on its side.", "Riff tried again. Wait a minute, then try once more.", { retryable: true }), { transient: true });
    }
    if (pred.status === "failed") {
      // A failed run is not billed: its hold is given back, whatever the provider measured.
      if (callId && !charged) await reconcileCost(predictionId, callId, ctx, urls, { ...pred, billed: null });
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
      const provider = pred.provider ?? opts.provider ?? undefined;
      if (callId && !charged) {
        await ctx.settle(callId, reported ?? pred.billed?.costMicroUsd ?? 0, predictionId);
        charged = true;
        await ctx.saveCheckpoint({
          predictionId,
          callId,
          urls,
          requestId: opts.requestId,
          charged: true,
          ...(provider ? { provider } : {}),
        });
      }
      // The provider billed the run, but its files are gone (Replicate deletes them an hour after a run): the job fails,
      // the person is refunded, and the cost is the service's own.
      if (pred.outputGone) await absorbGone(predictionId, ctx, pred, reported);
      let artifacts: PaidArtifact[];
      try {
        artifacts = await ctx.streamOutputs(outputUrls(pred.output));
      } catch (e) {
        if (isOutputGone(e)) await absorbGone(predictionId, ctx, pred, reported);
        if (e instanceof RiffError) throw e;
        throw new RiffError("storage_unavailable", "The file could not be saved.", "Try again.", { retryable: true, cause: e });
      }
      const made = pred.basis === "output" ? await measureMade(pred, artifacts) : undefined;
      await ctx.log({ actor: "runner", action: "settled", detail: { predictionId, costSource } });
      return {
        artifacts,
        costMicroUsd,
        costSource,
        predictionId,
        ...(provider ? { provider } : {}),
        ...(pred.basis ? { basis: pred.basis } : {}),
        ...(pred.metrics !== undefined ? { metrics: pred.metrics } : {}),
        ...(pred.billed ? { billed: pred.billed } : {}),
        ...(made ? { made } : {}),
        inputs: opts.inputs,
        output: pred.output,
      };
    }
  }
}

/** Logs a billed run whose result could not be kept as the service's own cost, forgets it, and fails the job. */
async function absorbGone(predictionId: string, ctx: PaidCtx, pred: Prediction, reported: MicroUsd | null): Promise<never> {
  await ctx.log({ actor: "runner", action: "absorbed", detail: { predictionId, reason: "output-gone", costMicroUsd: reported ?? pred.billed?.costMicroUsd ?? null } });
  await ctx.saveCheckpoint(FRESH_CHECKPOINT);
  throw outputGoneError();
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

/**
 * Settles a call that ended without a result. A cost the provider reported stands. A run billed by GPU time that was
 * cancelled while running bills the seconds it ran, which its adapter worked out (`billed`). Anything else (a run that
 * failed, one aborted before it started, a run billed per output that made nothing) costs nothing: its hold is given back.
 */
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
  if (pred.status === "canceled" && pred.billed && pred.billed.costMicroUsd > 0) {
    await ctx.settle(callId, pred.billed.costMicroUsd, predictionId);
    await ctx.log({ actor: "runner", action: "absorbed", detail: { predictionId, reason: "cancelled-while-running", costMicroUsd: pred.billed.costMicroUsd } });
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
