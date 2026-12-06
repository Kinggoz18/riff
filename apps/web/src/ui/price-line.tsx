"use client";

import { formatCost, formatUsd, type CostSource, type Estimate } from "@riff/core";

export function PriceAmount({ microUsd, estimated = false, unreported = false }: { microUsd: number; estimated?: boolean; unreported?: boolean }) {
  return <span className="font-mono" data-price-amount title={unreported ? "Some costs were not reported." : undefined}>
    {unreported && microUsd === 0 ? "Not reported" : `${formatUsd(microUsd)}${estimated ? " est." : ""}`}
  </span>;
}

export function SettledPrice({ microUsd, source, estimate }: { microUsd: number; source: CostSource; estimate: number | null }) {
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
const lineTitle = (estimate: Estimate) => estimate.lines.map((line) => `${line.later ? "Later, " : ""}${line.label}: ${line.microUsd === null ? "No price listed" : formatUsd(line.microUsd)}`).join("\n");

const NO_PRICE_HINT = "This model has no listed price, so Riff cannot estimate this take. What it costs is still recorded under Spent.";

export function PriceLine({ estimate, className = "", quietUnpriced = false, compact = false, extra }: { estimate: Estimate | null; className?: string; quietUnpriced?: boolean; compact?: boolean; /** Names a paid extra: the line reads "+ $X for …" instead of "About $X". */ extra?: string }) {
  const lead = extra ? "+ " : "About ";
  const tail = extra ? ` for ${extra}` : "";
  const unknownReason = estimate?.unknownReasons?.join("\n");
  // One line with no listed price does not hide the rest: the priced part is shown, and what is left out is named.
  const part = estimate && estimate.oneTake === null ? pricedPart(estimate) : null;
  if (part) {
    const left = `${part.unpriced.join(", ")} (not listed)`;
    const title = lineTitle(estimate!);
    if (compact) return <span className={`price-line font-mono text-xs text-muted ${className}`.trim()} data-price-line title={`About ${formatUsd(part.microUsd)} + ${left}\n${title}`}>~{formatUsd(part.microUsd)}+</span>;
    return <p className={`price-line font-mono text-xs text-muted ${className}`.trim()} data-price-line title={title}>{lead}{formatUsd(part.microUsd)} + {left}{tail}</p>;
  }
  if (!estimate || estimate.oneTake === null) {
    if (quietUnpriced) return <span className="sr-only" data-price-line>{unknownReason ? "Full price unknown" : "No price listed"}</span>;
    return (
      <p className={`price-line font-mono text-xs text-muted ${className}`.trim()} data-price-line title={unknownReason ?? NO_PRICE_HINT}>
        {unknownReason ? "Full price unknown" : "No price listed"}{tail}
      </p>
    );
  }
  const about = formatUsd(estimate.oneTake);
  const up = estimate.upTo === null || estimate.upTo === estimate.oneTake ? null : formatUsd(estimate.upTo);
  const title = lineTitle(estimate);
  if (compact) return <span className={`price-line font-mono text-xs text-muted ${className}`.trim()} data-price-line title={`About ${about}${up ? ` · up to ${up}` : ""}\n${title}`}>~{about}</span>;
  return (
    <p className={`price-line font-mono text-xs text-muted ${className}`.trim()} data-price-line title={title}>
      {lead}{about}{tail}
      {up ? ` · up to ${up}` : estimate.upTo === null ? " · upper total unknown" : ""}
    </p>
  );
}
