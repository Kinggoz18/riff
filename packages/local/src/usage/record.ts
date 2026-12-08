import {
  isRiffError,
  estimateVideoCall,
  inputVideoRateListed,
  lineCost,
  listedRateFromRaw,
  RiffError,
  usageFromPaid,
  type MicroUsd,
  type NewUsageEntry,
  type UsageMeter,
} from "@riff/core";
import { notifySpent } from "./events.js";

/** What a call's listed price depends on: the model, its listed rates, and how much of the model is asked for. */
export type CallPriceInput = {
  pick: { id: string };
  modelRates: Record<string, string> | null;
  /** Images, seconds or requests, in the unit the model lists its price in. A price per run is always one run. */
  units?: number;
  resolution?: string;
  generateAudio?: boolean;
  inputDurationSec?: number;
  billsInput?: boolean;
};

function priced(opts: CallPriceInput) {
  const rates = opts.modelRates ?? {};
  const rate = listedRateFromRaw(opts.pick.id, rates, opts.resolution, opts.generateAudio);
  const units = rate.unit === "run" ? 1 : opts.units ?? 1;
  // A voice billed by the character is recorded under the token unit, one to a character, as its provider counts them.
  const unit = (rate.unit === "second" ? "second" : rate.unit === "image" ? "image" : rate.unit === "character" ? "token" : "request") as NewUsageEntry["unit"];
  const billedUnits = units + (rate.unit === "second" && (opts.billsInput || inputVideoRateListed(rates)) ? opts.inputDurationSec ?? 0 : 0);
  const estimateMicroUsd = rate.unit === "second"
    ? estimateVideoCall({ rates }, { durationSec: units, resolution: opts.resolution ?? "model default", generateAudio: opts.generateAudio ?? false, ...(opts.inputDurationSec !== undefined ? { inputDurationSec: opts.inputDurationSec } : {}), billsInput: opts.billsInput, mode: "reference", referenceImages: 0 })
    : lineCost(rate, units);
  return { unit, billedUnits, estimateMicroUsd };
}

/**
 * The most one call can cost by its model's listed price, from what the call asks for, before it is made. Null when the
 * model lists no price. The call ledger holds this figure for the call (`CallLedger.reserve`, `upToMicroUsd`).
 */
export function listedCallCost(opts: CallPriceInput): MicroUsd | null {
  return priced(opts).estimateMicroUsd;
}

/** How many pictures a call asks for, read from the model input Riff built; one when the input does not say. */
export function requestedImages(input: unknown): number {
  const body = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  for (const key of ["num_images", "num_outputs", "n", "batch_size"]) {
    const n = body[key];
    if (typeof n === "number" && Number.isInteger(n) && n > 0) return n;
  }
  return 1;
}

export function paidWithEstimate(
  opts: Parameters<typeof usageFromPaid>[0] & { modelRates: Record<string, string>; resolution?: string; generateAudio?: boolean; inputDurationSec?: number; billsInput?: boolean },
): NewUsageEntry {
  const price = priced(opts);
  return usageFromPaid({
    ...opts,
    units: price.billedUnits,
    unit: price.unit,
    estimateMicroUsd: price.estimateMicroUsd,
  });
}

/** Record a charge. A throw becomes a retryable fail so complete is not called. */
export async function recordCharge(usage: UsageMeter, entry: NewUsageEntry): Promise<void> {
  try {
    await usage.record(entry);
    notifySpent();
  } catch (e) {
    if (isRiffError(e, "invalid_input")) throw e;
    throw new RiffError("internal", "The charge could not be recorded.", "The job will retry.", { retryable: true });
  }
}
