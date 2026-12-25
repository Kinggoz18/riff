import type { Deployment } from "../deployment.js";
import { overrideRoleValue } from "../router/override.js";
import { modelLabel } from "./model-label.js";
import { parseRolePick, type ProviderKind } from "./models.js";
import { picksForTier, presetDisplayName, providerPresets, QUALITY_TIERS, type QualityTier } from "./presets.js";
import type { ModelRole } from "./roles.js";

/** One model of a list a person picks from: its role value (`provider:id`) and the name every screen and answer gives it. */
export type ListedModel = { value: string; label: string };

/** The quality tiers a model is listed under for a role: most models have one, a few sit on two. */
export function modelTiers(role: ModelRole, value: string): QualityTier[] {
  const pick = parseRolePick(value);
  if (!pick) return [];
  const want = overrideRoleValue(pick);
  const tiers = providerPresets().filter((row) => row.role === role && overrideRoleValue({ provider: row.provider, id: row.id }) === want).map((row) => row.tier);
  return QUALITY_TIERS.filter((tier) => tiers.includes(tier));
}

/**
 * The Quality a model shows: the tier the person chose while the model is still on it, else the tier whose pick the model
 * is, else the first tier the model is listed under. Null for a model on no tier.
 */
export function shownTier(role: ModelRole, value: string, chosen: QualityTier | null): QualityTier | null {
  const tiers = modelTiers(role, value);
  if (chosen && tiers.includes(chosen)) return chosen;
  const pick = parseRolePick(value);
  const named = pick ? QUALITY_TIERS.find((tier) => picksForTier(tier)[role] === overrideRoleValue(pick)) : undefined;
  return named ?? tiers[0] ?? null;
}

/**
 * Listed models for one role, only for providers with a saved key. Where providers are not named, two providers' copies of a
 * model would read the same, so each name is listed once: the copy `rank` puts highest (one the person can use, one that uses
 * a free generation), else the first. `offered` says which models the service offers at all: it is asked before copies are
 * compared, so a copy nobody may pick never hides the one they may.
 */
export function listedModels(deployment: Pick<Deployment, "providerNames">, role: ModelRole, saved: Partial<Record<ProviderKind, boolean>>, rank?: (value: string) => number, tier?: QualityTier | null, offered?: (value: string) => boolean): ListedModel[] {
  const seen = new Set<string>();
  const out: ListedModel[] = [];
  for (const row of providerPresets()) {
    if (row.role !== role || !saved[row.provider]) continue;
    const value = overrideRoleValue({ provider: row.provider, id: row.id });
    if (tier && !modelTiers(role, value).includes(tier)) continue;
    if (seen.has(value) || (offered && !offered(value))) continue;
    seen.add(value);
    out.push({ value, label: modelLabel(deployment, row, presetDisplayName(row)) });
  }
  if (deployment.providerNames !== "hidden") return out;
  const byName = new Map<string, ListedModel>();
  for (const row of out) {
    const kept = byName.get(row.label);
    if (!kept || (rank ? rank(row.value) > rank(kept.value) : false)) byName.set(row.label, row);
  }
  return [...byName.values()];
}
