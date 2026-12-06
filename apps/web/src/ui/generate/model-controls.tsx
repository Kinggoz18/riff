"use client";

import { useEffect, useMemo, useState } from "react";
import {
  effectiveOverride,
  overrideRoleValue,
  parseRolePick,
  picksForTier,
  presetDisplayName,
  PROVIDER_LABELS,
  providerPresets,
  QUALITY_LABELS,
  QUALITY_TIERS,
  type ModelOverride,
  type ModelRole,
  type ProviderKind,
  type QualityTier,
} from "@riff/core";
import { getJson } from "@/settings/api";
import { ensureProviderCatalog } from "@/settings/provider-catalog";
import { FieldLabel } from "@/ui/fields";
import { Select, type SelectOption } from "@/ui/select";

export type OverrideRole = Extract<ModelRole, "videoPreview" | "image" | "imageEdit">;
type Saved = Record<ProviderKind, boolean>;

const DEFAULT = "default";
let savedCache: Saved | null = null;

function useSavedProviders(): Saved | null {
  const [saved, setSaved] = useState<Saved | null>(savedCache);
  useEffect(() => {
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
  }, []);
  return saved;
}

/** Listed models for one role, only for providers with a saved key. The value is the role value, `provider:id`. */
export function modelChoices(role: OverrideRole, saved: Saved): SelectOption[] {
  const seen = new Set<string>();
  const out: SelectOption[] = [];
  for (const row of providerPresets()) {
    if (row.role !== role || !saved[row.provider]) continue;
    const value = overrideRoleValue({ provider: row.provider, id: row.id });
    if (seen.has(value)) continue;
    seen.add(value);
    out.push({ value, label: `${presetDisplayName(row)} · ${PROVIDER_LABELS[row.provider]}` });
  }
  return out;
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
  const saved = useSavedProviders();
  const models = useMemo(() => (saved ? modelChoices(role, saved) : []), [role, saved]);
  if (!saved || models.length === 0) return null;
  const chosen = value ? overrideRoleValue(value) : DEFAULT;
  const modelOptions: SelectOption[] = [
    { value: DEFAULT, label: "Settings default" },
    ...models,
    ...(value && !models.some((row) => row.value === chosen) ? [{ value: chosen, label: value.id }] : []),
  ];
  const tier = tierOf(role, value, saved);
  const qualityOptions: SelectOption[] = [
    { value: DEFAULT, label: "Settings default" },
    ...QUALITY_TIERS.map((t) => ({ value: t, label: QUALITY_LABELS[t] })),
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
    </div>
  );
}
