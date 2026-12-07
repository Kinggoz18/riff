"use client";

import { formatPrice } from "@riff/core";
import { useUsageTotal, type UsageTotal } from "./usage-events";

export function usageTotalText(data: UsageTotal | null): string {
  return data ? `${formatPrice(data.microUsd)}${data.estimated ? " est." : ""}` : "…";
}

export function UsageHeaderTotal() {
  const data = useUsageTotal();
  const value = data ? formatPrice(data.microUsd) : "…";
  const est = data?.estimated === true;

  return (
    <span className="font-mono text-xs text-muted" data-spent>
      <span className="sr-only">Spent </span><span className="text-text">{value}</span>
      {est ? <span className="text-muted"> est.</span> : null}
    </span>
  );
}
