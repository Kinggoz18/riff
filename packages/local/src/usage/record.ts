import {
  computedCharge,
  isRiffError,
  estimateVideoCall,
  inputVideoRateListed,
  lineCost,
  listedRateFromRaw,
  replicatePageTiers,
  RiffError,
  sizedCall,
  usageFromPaid,
  type BilledCost,
  type ComputedCharge,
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
  /** Outputs one call makes, each billed in full (a sound model's samples, `outputsPerCall`). One when not given. */
  outputs?: number;
  /** A call billed by the token that is longer than a usual one (planning a film): the most it reads and writes. */
  tokens?: { input: number; output: number };
};

function priced(opts: CallPriceInput) {
  const rates = opts.modelRates ?? {};
  const listed = listedRateFromRaw(opts.pick.id, rates, opts.resolution, opts.generateAudio);
  const rate = opts.tokens ? sizedCall({ [opts.pick.id]: { ...listed, tariffs: rates } }, opts.pick.id, opts.tokens)[opts.pick.id]! : listed;
  // A call that makes several outputs bills each one's seconds: two 6-second samples are 12 seconds.
  const units = rate.unit === "run" ? 1 : (opts.units ?? 1) * (rate.unit === "second" ? Math.max(1, Math.floor(opts.outputs ?? 1)) : 1);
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
  for (const key of ["num_images", "number_of_images", "max_images", "num_outputs", "n", "batch_size"]) {
    const n = body[key];
    if (typeof n === "number" && Number.isInteger(n) && n > 0) return n;
  }
  return 1;
}

/**
 * A charge entry, with the cost Riff worked out for it where the provider sends no bill (`computedCharge`). `recordCharge`
 * records the entry and settles it with that cost at once; `computed` itself is never stored.
 */
export type ChargeEntry = NewUsageEntry & { computed?: ComputedCharge };

/** A GPU-time run's cost as its adapter worked it out: the seconds it ran at the hardware's price. */
function fromBilled(billed: BilledCost): ComputedCharge {
  return { status: "actual", costMicroUsd: billed.costMicroUsd, units: billed.evidence.lines.reduce((sum, line) => sum + (line.quantity ?? 0), 0), unit: "second", evidence: billed.evidence };
}

/**
 * The usage entry for a finished paid call: its listed estimate, and, where the provider sends no bill (Replicate), the
 * cost worked out from what the run made and what the provider measured. That cost replaces the units the call asked for
 * with the units it used, and for a language model with no token count, the estimate with one made from the text.
 */
export function paidWithEstimate(
  opts: Parameters<typeof usageFromPaid>[0] & { modelRates: Record<string, string>; resolution?: string; generateAudio?: boolean; inputDurationSec?: number; billsInput?: boolean; outputs?: number },
): ChargeEntry {
  const price = priced(opts);
  const entry = usageFromPaid({
    ...opts,
    units: price.billedUnits,
    unit: price.unit,
    estimateMicroUsd: price.estimateMicroUsd,
  });
  if (entry.costSource !== "settling") return entry;
  const result = opts.result;
  const computed = result.billed
    ? fromBilled(result.billed)
    : computedCharge({
        model: opts.pick.id,
        rates: opts.modelRates,
        basis: result.basis,
        metrics: result.metrics,
        made: result.made,
        inputs: result.inputs,
        output: result.output,
        resolution: opts.resolution,
        generateAudio: opts.generateAudio,
        inputDurationSec: opts.inputDurationSec,
        billsInput: opts.billsInput,
        tiers: opts.pick.provider === "replicate" ? replicatePageTiers(opts.pick.id) : [],
      });
  if (!computed) return entry;
  return { ...entry, units: computed.units, unit: computed.unit, ...(computed.status === "estimate" ? { estimateMicroUsd: computed.costMicroUsd } : {}), computed };
}

/**
 * Record a charge. A cost Riff worked out (`ChargeEntry.computed`) settles the entry at once: an exact one as the actual
 * cost, with its lines as evidence; a text estimate as the estimate, with its lines. A throw becomes a retryable fail so
 * complete is not called.
 */
export async function recordCharge(usage: UsageMeter, entry: ChargeEntry): Promise<void> {
  const { computed, ...plain } = entry;
  try {
    const stored = await usage.record(plain);
    if (computed && stored.costSource === "settling") {
      await usage.settle(
        stored.id,
        computed.status === "actual"
          ? { costSource: "reported", costMicroUsd: computed.costMicroUsd, billing: computed.evidence }
          : { costSource: "not_reported", billing: computed.evidence },
      );
    }
    notifySpent();
  } catch (e) {
    if (isRiffError(e, "invalid_input")) throw e;
    throw new RiffError("internal", "The charge could not be recorded.", "The job will retry.", { retryable: true });
  }
}
