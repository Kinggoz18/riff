"use client";

import { useEffect, useMemo, useState } from "react";
import { defaultSizeTier, withinDefaultSize, type BillingSummary } from "@riff/core";
import { deployment } from "@/brand";
import { getJson } from "@/settings/api";
import { useGuest } from "./guest";

/**
 * Free generations, where models depend on credit (`deployment.modelAccess` is "by-credit"): how many are left, on which
 * models (`provider:id`), and whether every other model is locked because the person has no credit of their own. Null
 * in the free app, and where free generations are not offered.
 */
export type FreeGenerations = { left: number; total: number; models: ReadonlySet<string>; locked: boolean };

/** What Create may offer while the person has no credit: only the free generations' models, and only for pictures. */
export type ModelLock = { allowed: ReadonlySet<string>; freeLeft: number };

type Known = { free: FreeGenerations | null; locked: boolean; availableMicroUsd: number };

let known: { at: number; value: Known } | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<(value: Known) => void>();
const FRESH_MS = 15_000;

function load(): Promise<void> {
  loading ??= getJson<{ summary: BillingSummary }>("/api/billing/summary").then((res) => {
    loading = null;
    if (!res.ok) return;
    const { credits, freeImages } = res.data.summary;
    const locked = credits.availableMicroUsd <= 0;
    const value: Known = {
      free: freeImages ? { left: freeImages.left, total: freeImages.total, models: new Set(freeImages.models), locked } : null,
      locked,
      availableMicroUsd: credits.availableMicroUsd,
    };
    known = { at: Date.now(), value };
    for (const listener of listeners) listener(value);
  });
  return loading;
}

/** Reads the count again, for example once a take has started or ended, and updates every screen that shows it. */
export function refreshFreeGenerations(): void {
  if (deployment.modelAccess !== "by-credit") return;
  known = null;
  void load();
}

function useKnown(): Known | null {
  const [value, setValue] = useState<Known | null>(known?.value ?? null);
  // A guest has no balance to read; the models show as they are until they sign in.
  const { visitor } = useGuest();
  useEffect(() => {
    if (deployment.modelAccess !== "by-credit" || visitor) return;
    listeners.add(setValue);
    if (known && Date.now() - known.at < FRESH_MS) setValue(known.value);
    else void load();
    return () => {
      listeners.delete(setValue);
    };
  }, [visitor]);
  return value;
}

export function useFreeGenerations(): FreeGenerations | null {
  return useKnown()?.free ?? null;
}

/** Null when nothing is locked (the free app, or someone with credit). */
export function useModelLock(): ModelLock | null {
  const value = useKnown();
  return useMemo(() => {
    if (!value?.locked) return null;
    const left = value.free?.left ?? 0;
    // No credit of one's own: only the free generations' models stay open (none where they aren't offered, or are used).
    return { allowed: left > 0 && value.free ? value.free.models : new Set<string>(), freeLeft: left };
  }, [value]);
}

/** What the person can spend now, where they pay from a balance; null in the free app and until it is read. */
export function useBalance(): number | null {
  return useKnown()?.availableMicroUsd ?? null;
}

/** Whether a take on this model (`provider:id`) uses a free generation instead of credit. */
export function usesFreeGeneration(free: FreeGenerations | null, pick: string | null | undefined): boolean {
  return Boolean(free && pick && free.left > 0 && free.models.has(pick));
}

/** "3 free generations left", "1 free generation left", "No free generations left". */
export function freeGenerationsLeft(left: number): string {
  return left <= 0 ? "No free generations left" : `${left} free ${left === 1 ? "generation" : "generations"} left`;
}

/**
 * A picture's size and the free generations. Free pictures are made at the model's default size or smaller; a larger one is
 * paid from credit. `freeLeft` is the count to show when this picture uses a free generation (null when it does not),
 * `upTo` the largest free size when the model is a free one (null otherwise), and `needsCredit` true when a larger size is
 * chosen by someone with no credit of their own.
 */
export type FreeSize = { freeLeft: number | null; upTo: string | null; locked: boolean; needsCredit: boolean };

export function freeAtSize(free: FreeGenerations | null, lock: ModelLock | null, pick: string | null | undefined, sizes: readonly string[], size: string | null | undefined): FreeSize {
  const onFree = usesFreeGeneration(free, pick);
  const within = withinDefaultSize(sizes, size);
  return {
    freeLeft: onFree && within ? free!.left : null,
    upTo: onFree ? defaultSizeTier(sizes) : null,
    locked: lock !== null,
    needsCredit: onFree && !within && lock !== null,
  };
}

export function useFreeAtSize(pick: string | null | undefined, sizes: readonly string[], size: string | null | undefined): FreeSize {
  return freeAtSize(useFreeGenerations(), useModelLock(), pick, sizes, size);
}
