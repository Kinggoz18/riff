import {
  isRiffError,
  estimateVideoCall,
  inputVideoRateListed,
  lineCost,
  listedRateFromRaw,
  RiffError,
  usageFromPaid,
  type NewUsageEntry,
  type UsageMeter,
} from "@riff/core";
import { notifySpent } from "./events.js";

export function paidWithEstimate(
  opts: Parameters<typeof usageFromPaid>[0] & { modelRates: Record<string, string>; resolution?: string; generateAudio?: boolean; inputDurationSec?: number; billsInput?: boolean },
): NewUsageEntry {
  const rate = listedRateFromRaw(opts.pick.id, opts.modelRates, opts.resolution, opts.generateAudio);
  const units = rate.unit === "run" ? 1 : opts.units ?? 1;
  const unit = (rate.unit === "second" ? "second" : rate.unit === "image" ? "image" : "request");
  return usageFromPaid({
    ...opts,
    units: units + (rate.unit === "second" && (opts.billsInput || inputVideoRateListed(opts.modelRates)) ? opts.inputDurationSec ?? 0 : 0),
    unit,
    estimateMicroUsd: rate.unit === "second" ? estimateVideoCall({ rates: opts.modelRates }, { durationSec: units, resolution: opts.resolution ?? "model default", generateAudio: opts.generateAudio ?? false, ...(opts.inputDurationSec !== undefined ? { inputDurationSec: opts.inputDurationSec } : {}), billsInput: opts.billsInput, mode: "reference", referenceImages: 0 }) : lineCost(rate, units),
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
