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

export type OverrideRole = Extract<ModelRole, "videoPreview" | "image" | "imageEdit">;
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
export function modelChoices(role: OverrideRole, saved: Saved, rank?: (value: string) => number): SelectOption[] {
  const seen = new Set<string>();
  const out: SelectOption[] = [];
  for (const row of providerPresets()) {
    if (row.role !== role || !saved[row.provider]) continue;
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

/** The pick a quality tier names for this role, or null when that provider has no saved key. */
export function tierOverride(role: OverrideRole, tier: QualityTier, saved: Saved): ModelOverride | null {
  const pick = parseRolePick(picksForTier(tier)[role]);
  if (!pick || !saved[pick.provider]) return null;
  return { provider: pick.provider, id: pick.id };
}

function tierOf(role: OverrideRole, value: ModelOverride | null, saved: Saved): QualityTier | null {
  if (!value) return null;
  const now = overrideRoleValue(value);
  return QUALITY_TIERS.find((tier) => {
    const pick = tierOverride(role, tier, saved);
    return pick ? overrideRoleValue(pick) === now : false;
  }) ?? null;
}

/**
 * Where models depend on credit, someone without credit keeps only their free generations' models (pictures only). A
 * locked choice moves to the first free model for this role, so the job runs, and is priced, on what the person can use.
 * Create runs this whether or not the model list is open (`list` false).
 */
export function useOpenModels(role: OverrideRole, settingsPick: string, value: ModelOverride | null, onChange: (next: ModelOverride | null) => void, list = true) {
  const lock = useModelLock();
  // Without the list on screen, the saved keys are read only when something is locked (never in the free app).
  const saved = useSavedProviders(list || lock !== null);
  // Where the service chooses the models, a model off its roster is never listed or chosen.
  const { ready, roster } = useModelRoster();
  const open = useCallback((pick: string) => rosterAllows(roster, role, pick) && (!lock || (role !== "videoPreview" && lock.allowed.has(pick))), [lock, role, roster]);
  const free = useFreeGenerations();
  // Of two copies of a model: one the person can use, then one that uses a free generation, then the one on the provider
  // their Settings pick is on.
  const models = useMemo(() => {
    const home = parseRolePick(settingsPick)?.provider;
    const rank = (value: string) => (lock && !open(value) ? 0 : 1) * 4 + (role !== "videoPreview" && usesFreeGeneration(free, value) ? 2 : 0) + (parseRolePick(value)?.provider === home ? 1 : 0);
    return saved && ready ? modelChoices(role, saved, rank).filter((row) => rosterAllows(roster, role, row.value)) : [];
  }, [role, saved, lock, open, settingsPick, free, ready, roster]);
  const firstOpen = models.find((row) => open(row.value)) ?? null;
  const chosenOpen = open(value ? overrideRoleValue(value) : settingsPick);
  useEffect(() => {
    if (!lock || chosenOpen || !firstOpen) return;
    const pick = parseRolePick(firstOpen.value);
    if (pick) onChange({ provider: pick.provider, id: pick.id });
  }, [lock, chosenOpen, firstOpen, onChange]);
  return { saved, lock, models, open };
}

/** Model and quality for this job only. Settings are not touched. */
export function ModelControls({
  role,
  settingsPick,
  value,
  disabled,
  onChange,
}: {
  role: OverrideRole;
  /** The Settings pick for this role, as `provider:id`. */
  settingsPick: string;
  value: ModelOverride | null;
  disabled?: boolean;
  onChange: (next: ModelOverride | null) => void;
}) {
  const { saved, lock, models, open } = useOpenModels(role, settingsPick, value, onChange);
  const chosen = value ? overrideRoleValue(value) : DEFAULT;
  if (!saved || models.length === 0) return null;
  const modelOptions: SelectOption[] = [
    { value: DEFAULT, label: "Settings default", disabled: !open(settingsPick) },
    ...models.map((row) => ({ ...row, disabled: !open(row.value) })),
    ...(value && !models.some((row) => row.value === chosen) ? [{ value: chosen, label: modelLabel(deployment, value), disabled: !open(chosen) }] : []),
  ];
  const tier = tierOf(role, value, saved);
  const qualityOptions: SelectOption[] = [
    { value: DEFAULT, label: "Settings default", disabled: !open(settingsPick) },
    ...QUALITY_TIERS.map((t) => {
      const pick = tierOverride(role, t, saved);
      return { value: t, label: QUALITY_LABELS[t], disabled: !pick || !open(overrideRoleValue(pick)) };
    }),
    ...(value && !tier ? [{ value: "model", label: "Model picked" }] : []),
  ];
  const apply = (next: ModelOverride | null) => onChange(next ? effectiveOverride({ [role]: settingsPick } as Record<ModelRole, string>, role, next) : null);
  return (
    <div className="create-model-controls" role="group" aria-label="Model for this job">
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
            if (pick) apply({ provider: pick.provider, id: pick.id });
          }}
        />
      </div>
      <div className="create-model-field">
        <FieldLabel htmlFor="create-quality">Quality</FieldLabel>
        <Select
          id="create-quality"
          value={value ? (tier ?? "model") : DEFAULT}
          options={qualityOptions}
          disabled={disabled}
          onChange={(next) => {
            if (next === DEFAULT) return onChange(null);
            if (next === "model") return;
            const pick = tierOverride(role, next as QualityTier, saved);
            if (pick) apply(pick);
          }}
        />
      </div>
      {lock ? (
        <p className="create-model-lock text-xs text-muted" data-free-generations="">
          {role === "videoPreview"
            ? <><LockGlyph decorative /> Video models locked · </>
            : lock.freeLeft > 0
              ? <>{freeGenerationsLeft(lock.freeLeft)} · <LockGlyph decorative /> other models locked · </>
              : <>{freeGenerationsLeft(0)} · </>}
          <a className="underline underline-offset-2 hover:text-[color:var(--text)]" href="/settings/plan">Add credit</a>
          {role !== "videoPreview" && lock.freeLeft <= 0 ? " to keep making images" : ""}
        </p>
      ) : null}
      {lock ? <TipLine tipKey="plan-locked-model" className="eng-lock-note" /> : null}
    </div>
  );
}
