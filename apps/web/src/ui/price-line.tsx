"use client";

import { formatCost, formatPrice, paidAmount, type CostSource, type Estimate } from "@riff/core";

/** What was paid. `free`: a free generation paid for some of it, so it reads "Free generation" (with any rest after it). */
export function PriceAmount({ microUsd, estimated = false, unreported = false, free = false }: { microUsd: number; estimated?: boolean; unreported?: boolean; free?: boolean }) {
  const paid = `${formatPrice(microUsd)}${estimated ? " est." : ""}`;
  if (free) return <span className="font-mono" data-price-amount data-free-generation="">{microUsd > 0 ? `Free generation + ${paid}` : "Free generation"}</span>;
  return <span className="font-mono" data-price-amount title={unreported ? "Some costs were not reported." : undefined}>
    {unreported && microUsd === 0 ? "Not reported" : paid}
  </span>;
}

/** One call's cost after it ran; `free` is the part a free generation paid for, which reads "Free generation" instead. */
export function SettledPrice({ microUsd, source, estimate, free = 0 }: { microUsd: number; source: CostSource; estimate: number | null; free?: number }) {
  if (free > 0) {
    const paid = paidAmount({ costSource: source, costMicroUsd: microUsd, estimateMicroUsd: estimate, freeMicroUsd: free });
    return <PriceAmount microUsd={paid.microUsd} estimated={paid.estimated} free />;
  }
  return <span className="font-mono" data-price-amount>{formatCost(microUsd, source, estimate)}</span>;
}

/**
 * The priced part of an estimate that has an unpriced line: the sum of what has a price and the labels of what has
 * none. Null when nothing is priced, or when the estimate could not be worked out at all.
 */
export function pricedPart(estimate: Estimate): { microUsd: number; unpriced: string[] } | null {
  if (estimate.unknownReasons?.length || estimate.reviewError) return null;
  // A later step (HD after drafts) is not part of this step's figure, priced or not.
  const own = estimate.lines.filter((line) => !line.later);
  const priced = own.filter((line) => line.microUsd !== null);
  const unpriced = [...new Set(own.filter((line) => line.microUsd === null).map((line) => line.label.toLowerCase()))];
  return priced.length && unpriced.length ? { microUsd: priced.reduce((sum, line) => sum + line.microUsd!, 0), unpriced } : null;
}

/** The lines behind a price, for its tooltip: a later step is named as one. */
const lineTitle = (estimate: Estimate) => estimate.lines.map((line) => `${line.later ? "Later, " : ""}${line.label}: ${line.microUsd === null ? "No price listed" : formatPrice(line.microUsd)}`).join("\n");

const NO_PRICE_HINT = "This model has no listed price, so Riff cannot estimate this take. What it costs is still recorded under Spent.";

/**
 * A job whose main call uses one of the person's free generations: the line says so instead of a price, with how many
 * are left, and adds what the job's other calls (a check, a choice) still cost.
 */
export function freeGenerationWords(estimate: Estimate | null, left: number, compact: boolean): { text: string; title: string } {
  const own = estimate?.lines.filter((line) => !line.later) ?? [];
  // The free generation covers the job's picture; its other calls (a check, a choice) are paid as usual.
  const main = own.find((line) => line.label === "Still") ?? own[0];
  const rest = own.filter((line) => line !== main).reduce((sum, line) => sum + (line.microUsd ?? 0), 0);
  return {
    text: rest > 0 ? `Uses 1 free generation + ${compact ? "~" : "about "}${formatPrice(rest)}` : `Uses 1 free generation · ${left} left`,
    title: `You have ${left} free ${left === 1 ? "generation" : "generations"} left.${rest > 0 ? ` The rest is about ${formatPrice(rest)}.` : ""}`,
  };
}

function FreeGenerationLine({ estimate, left, className, compact }: { estimate: Estimate | null; left: number; className: string; compact: boolean }) {
  const { text, title } = freeGenerationWords(estimate, left, compact);
  return compact
    ? <span className={`price-line font-mono text-xs text-muted ${className}`.trim()} data-price-line data-free-generation title={title}>{text}</span>
    : <p className={`price-line font-mono text-xs text-muted ${className}`.trim()} data-price-line data-free-generation title={title}>{text}</p>;
}

/** The price of what is about to run. An estimate of null is one still being asked for; a model with no rate answers with one that says so. */
export function PriceLine({ estimate, className = "", quietUnpriced = false, compact = false, extra, freeLeft = null }: {
  estimate: Estimate | null;
  className?: string;
  quietUnpriced?: boolean;
  compact?: boolean;
  /** Names a paid extra: the line reads "+ $X for …" instead of "About $X". */
  extra?: string;
  /** Free generations left, when this job's model is a free one: the line says it uses one instead of a price. */
  freeLeft?: number | null;
}) {
  if (freeLeft !== null && freeLeft > 0 && estimate && !estimate.reviewError) return <FreeGenerationLine estimate={estimate} left={freeLeft} className={className} compact={compact} />;
  if (!estimate) {
    if (quietUnpriced) return <span className="sr-only" data-price-line>Working out the price</span>;
    if (compact) return <span className={`price-line font-mono text-xs text-muted ${className}`.trim()} data-price-line title="Working out the price">…</span>;
    return <p className={`price-line font-mono text-xs text-muted ${className}`.trim()} data-price-line>Working out the price…</p>;
  }
  const lead = extra ? "+ " : "About ";
  const tail = extra ? ` for ${extra}` : "";
  // A check that failed or was refused says nothing about what the model lists: its reason is the tooltip.
  const unknownReason = estimate.unknownReasons?.join("\n") || estimate.reviewError;
  // One line with no listed price does not hide the rest: the priced part is shown, and what is left out is named.
  const part = estimate.oneTake === null ? pricedPart(estimate) : null;
  if (part) {
    const left = `${part.unpriced.join(", ")} (not listed)`;
    const title = lineTitle(estimate);
    if (compact) return <span className={`price-line font-mono text-xs text-muted ${className}`.trim()} data-price-line title={`About ${formatPrice(part.microUsd)} + ${left}\n${title}`}>~{formatPrice(part.microUsd)}+</span>;
    return <p className={`price-line font-mono text-xs text-muted ${className}`.trim()} data-price-line title={title}>{lead}{formatPrice(part.microUsd)} + {left}{tail}</p>;
  }
  if (estimate.oneTake === null) {
    if (quietUnpriced) return <span className="sr-only" data-price-line>{unknownReason ? "Full price unknown" : "No price listed"}</span>;
    return (
      <p className={`price-line font-mono text-xs text-muted ${className}`.trim()} data-price-line title={unknownReason ?? NO_PRICE_HINT}>
        {unknownReason ? "Full price unknown" : "No price listed"}{tail}
      </p>
    );
  }
  const about = formatPrice(estimate.oneTake);
  const up = estimate.upTo === null || estimate.upTo === estimate.oneTake ? null : formatPrice(estimate.upTo);
  const title = lineTitle(estimate);
  if (compact) return <span className={`price-line font-mono text-xs text-muted ${className}`.trim()} data-price-line title={`About ${about}${up ? ` · up to ${up}` : ""}\n${title}`}>~{about}</span>;
  return (
    <p className={`price-line font-mono text-xs text-muted ${className}`.trim()} data-price-line title={title}>
      {lead}{about}{tail}
      {up ? ` · up to ${up}` : estimate.upTo === null ? " · upper total unknown" : ""}
    </p>
  );
}
