"use client";

import { TipLine } from "@/ui/engagement/engagement-ui";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  effectiveOverride,
  overrideRoleValue,
  parseRolePick,
  picksForTier,
  presetDisplayName,
  modelLabel,
  providerPresets,
  rosterAllows,
  QUALITY_LABELS,
  QUALITY_TIERS,
  type ModelOverride,
  type ModelRole,
  type ProviderKind,
  type QualityTier,
} from "@riff/core";
import { deployment } from "@/brand";
import { getJson } from "@/settings/api";
import { ensureProviderCatalog } from "@/settings/provider-catalog";
import { useModelRoster } from "@/settings/roster";
import { FieldLabel } from "@/ui/fields";
import { LockGlyph, Select, type SelectOption } from "@/ui/select";
import { freeGenerationsLeft, useFreeGenerations, useModelLock, usesFreeGeneration } from "@/ui/model-access";

/** Work whose model a person can choose for one job: a clip or a picture, and what the Editor's edits use. */
export type OverrideRole = Extract<ModelRole, "videoPreview" | "image" | "imageEdit" | "videoEdit" | "upscale" | "sfx" | "speech" | "lipSync">;
type Saved = Record<ProviderKind, boolean>;

const DEFAULT = "default";
let savedCache: Saved | null = null;

function useSavedProviders(active = true): Saved | null {
  const [saved, setSaved] = useState<Saved | null>(savedCache);
  useEffect(() => {
    if (!active) return;
    // Refresh on every mount so a key added in Settings shows without a reload; the cached answer covers the first paint.
    let live = true;
    void ensureProviderCatalog().then(() => getJson<Saved>("/api/settings/providers")).then((got) => {
      if (!live || !got.ok) return;
      savedCache = got.data;
      setSaved(got.data);
    });
    return () => {
      live = false;
    };
  }, [active]);
  return saved;
}

/**
 * Listed models for one role, only for providers with a saved key. The value is the role value, `provider:id`. Where
 * providers are not named, two providers' copies of a model would read the same, so each name is listed once: the copy
 * `rank` puts highest (one the person can use, one that uses a free generation), else the first.
 */
export function modelChoices(role: OverrideRole, saved: Saved, rank?: (value: string) => number, tier?: QualityTier | null): SelectOption[] {
  const seen = new Set<string>();
  const out: SelectOption[] = [];
  for (const row of providerPresets()) {
    if (row.role !== role || !saved[row.provider]) continue;
    if (tier && !modelTiers(role, overrideRoleValue({ provider: row.provider, id: row.id })).includes(tier)) continue;
    const value = overrideRoleValue({ provider: row.provider, id: row.id });
    if (seen.has(value)) continue;
    seen.add(value);
    out.push({ value, label: modelLabel(deployment, row, presetDisplayName(row)) });
  }
  if (deployment.providerNames !== "hidden") return out;
  const byName = new Map<string, SelectOption>();
  for (const row of out) {
    const kept = byName.get(row.label);
    if (!kept || (rank ? rank(row.value) > rank(kept.value) : false)) byName.set(row.label, row);
  }
  return [...byName.values()];
}

/** The quality tiers a model is listed under for a role: most models have one, a few sit on two. */
export function modelTiers(role: OverrideRole, value: string): QualityTier[] {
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
export function shownTier(role: OverrideRole, value: string, chosen: QualityTier | null): QualityTier | null {
  const tiers = modelTiers(role, value);
  if (chosen && tiers.includes(chosen)) return chosen;
  const pick = parseRolePick(value);
  const named = pick ? QUALITY_TIERS.find((tier) => picksForTier(tier)[role] === overrideRoleValue(pick)) : undefined;
  return named ?? tiers[0] ?? null;
}

/** The pick a quality tier names for this role, or null when that provider has no saved key. */
export function tierOverride(role: OverrideRole, tier: QualityTier, saved: Saved): ModelOverride | null {
  const pick = parseRolePick(picksForTier(tier)[role]);
  if (!pick || !saved[pick.provider]) return null;
  return { provider: pick.provider, id: pick.id };
}

/**
 * Where models depend on credit, someone without credit keeps only their free generations' models (pictures only). A
 * locked choice moves to the first free model for this role, so the job runs, and is priced, on what the person can use.
 * Create runs this whether or not the model list is open (`list` false).
 */
export function useOpenModels(role: OverrideRole, settingsPick: string, value: ModelOverride | null, onChange: (next: ModelOverride | null) => void, list = true, tier: QualityTier | null = null) {
  const lock = useModelLock();
  // Without the list on screen, the saved keys are read only when something is locked (never in the free app).
  const saved = useSavedProviders(list || lock !== null);
  // Where the service chooses the models, a model off its roster is never listed or chosen.
  const { ready, roster } = useModelRoster();
  const open = useCallback((pick: string) => rosterAllows(roster, role, pick) && (!lock || (role !== "videoPreview" && lock.allowed.has(pick))), [lock, role, roster]);
  const free = useFreeGenerations();
  // Of two copies of a model: one the person can use, then one that uses a free generation, then the one on the provider
  // their Settings pick is on.
  // The models of one quality tier, or of every tier.
  const listFor = useCallback((only: QualityTier | null) => {
    const home = parseRolePick(settingsPick)?.provider;
    const rank = (value: string) => (lock && !open(value) ? 0 : 1) * 4 + (role !== "videoPreview" && usesFreeGeneration(free, value) ? 2 : 0) + (parseRolePick(value)?.provider === home ? 1 : 0);
    return saved && ready ? modelChoices(role, saved, rank, only).filter((row) => rosterAllows(roster, role, row.value)) : [];
  }, [role, saved, lock, open, settingsPick, free, ready, roster]);
  const allModels = useMemo(() => listFor(null), [listFor]);
  const models = useMemo(() => (tier ? listFor(tier) : allModels), [listFor, tier, allModels]);
  const firstOpen = allModels.find((row) => open(row.value)) ?? null;
  const chosenOpen = open(value ? overrideRoleValue(value) : settingsPick);
  useEffect(() => {
    if (!lock || chosenOpen || !firstOpen) return;
    const pick = parseRolePick(firstOpen.value);
    if (pick) onChange({ provider: pick.provider, id: pick.id });
  }, [lock, chosenOpen, firstOpen, onChange]);
  return { saved, lock, models, open, listFor };
}

/** What someone without credit is told under a model list: what is locked, what is still free, and where to add credit. */
export function LockedModels({ role, lock }: { role: OverrideRole; lock: NonNullable<ReturnType<typeof useModelLock>> }) {
  return <>
    <p className="create-model-lock text-xs text-muted" data-free-generations="">
      {role === "videoPreview"
        ? <><LockGlyph decorative /> Video models locked · </>
        : lock.freeLeft > 0
          ? <>{freeGenerationsLeft(lock.freeLeft)} · <LockGlyph decorative /> other models locked · </>
          : <>{freeGenerationsLeft(0)} · </>}
      <a className="underline underline-offset-2 hover:text-[color:var(--text)]" href="/settings/plan">Add credit</a>
      {role !== "videoPreview" && lock.freeLeft <= 0 ? " to keep making images" : ""}
    </p>
    <TipLine tipKey="plan-locked-model" className="eng-lock-note" />
  </>;
}

/**
 * Quality and model for this job only; Settings are not touched. Quality chooses the tier, and the Model list holds only that
 * tier's models, so a person sets how much a job may cost first and then picks among models of that cost. Without a pick
 * of their own, the tier is their Settings model's.
 */
export function ModelControls({
  role,
  settingsPick,
  value,
  disabled,
  standingLabel = "Settings default",
  onChange,
}: {
  role: OverrideRole;
  /** The Settings pick for this role, as `provider:id`. */
  settingsPick: string;
  value: ModelOverride | null;
  disabled?: boolean;
  /** What following `settingsPick` is called: a shot follows its film. */
  standingLabel?: string;
  onChange: (next: ModelOverride | null) => void;
}) {
  const [chosenTier, setChosenTier] = useState<QualityTier | null>(null);
  const current = value ? overrideRoleValue(value) : settingsPick;
  const tier = shownTier(role, current, chosenTier);
  const { saved, lock, models, open, listFor } = useOpenModels(role, settingsPick, value, onChange, true, tier);
  const chosen = value ? overrideRoleValue(value) : DEFAULT;
  if (!saved || models.length === 0) return null;
  const settingsInTier = !tier || modelTiers(role, settingsPick).includes(tier);
  const modelOptions: SelectOption[] = [
    ...(settingsInTier ? [{ value: DEFAULT, label: standingLabel, disabled: !open(settingsPick) }] : []),
    ...models.map((row) => ({ ...row, disabled: !open(row.value) })),
    ...(value && !models.some((row) => row.value === chosen) ? [{ value: chosen, label: modelLabel(deployment, value), disabled: !open(chosen) }] : []),
  ];
  // A tier is offered when one of its models can run for this person.
  const tierFirst = (t: QualityTier): ModelOverride | null => {
    const named = tierOverride(role, t, saved);
    if (named && open(overrideRoleValue(named))) return named;
    const row = listFor(t).find((option) => open(option.value));
    const pick = row ? parseRolePick(row.value) : null;
    return pick ? { provider: pick.provider, id: pick.id } : null;
  };
  const qualityOptions: SelectOption[] = QUALITY_TIERS.map((t) => ({ value: t, label: QUALITY_LABELS[t], disabled: !tierFirst(t) }));
  const apply = (next: ModelOverride | null) => onChange(next ? effectiveOverride({ [role]: settingsPick } as Record<ModelRole, string>, role, next) : null);
  const choose = (next: ModelOverride) => (overrideRoleValue(next) === settingsPick ? onChange(null) : apply(next));
  return (
    // Quality comes first: it decides which models the Model list beside or under it offers.
    <div className="create-model-controls" role="group" aria-label="Model for this job">
      <div className="create-model-field">
        <FieldLabel htmlFor="create-quality">Quality</FieldLabel>
        <Select
          id="create-quality"
          value={tier ?? ""}
          options={tier ? qualityOptions : [{ value: "", label: "Model picked" }, ...qualityOptions]}
          disabled={disabled}
          onChange={(next) => {
            const t = QUALITY_TIERS.find((option) => option === next);
            if (!t) return;
            const pick = tierFirst(t);
            if (!pick) return;
            setChosenTier(t);
            // The Settings model stays the choice when it is on the chosen tier.
            if (modelTiers(role, settingsPick).includes(t) && open(settingsPick) && overrideRoleValue(pick) === settingsPick) return onChange(null);
            choose(pick);
          }}
        />
      </div>
      <div className="create-model-field">
        <FieldLabel htmlFor="create-model">Model</FieldLabel>
        <Select
          id="create-model"
          value={chosen}
          options={modelOptions}
          disabled={disabled}
          onChange={(next) => {
            if (next === DEFAULT) return onChange(null);
            const pick = parseRolePick(next);
            if (pick) choose({ provider: pick.provider, id: pick.id });
          }}
        />
      </div>
      {lock ? <LockedModels role={role} lock={lock} /> : null}
    </div>
  );
}
