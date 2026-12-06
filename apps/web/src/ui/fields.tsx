"use client";

import { useState, type ReactNode } from "react";
import {
  defaultProviderFor,
  encodeRolePick,
  listedPresetId,
  isTextRole,
  parseRolePick,
  roleTakesFaces,
  presetByPick,
  presetDisplayName,
  presetFor,
  picksForTier,
  ROLE_LABELS,
  PROVIDER_KINDS,
  providerPresets,
  PROVIDER_LABELS,
  QUALITY_LABELS,
  QUALITY_TIERS,
  type ProviderKind,
  type QualityPreset,
} from "@riff/core";
import {
  optionLabel,
  optionValue,
  ROLE_FIELDS,
  type DeadPin,
  type ModelRoles,
  type RoleKey,
  type RoleLists,
  type RoleOption,
} from "@/settings/types";
import { Select } from "./select";

export function FieldLabel({
  htmlFor,
  children,
  mark,
}: {
  htmlFor: string;
  children: ReactNode;
  mark?: "required" | "optional";
}) {
  return (
    <label htmlFor={htmlFor} className="label field-label">
      {children}
      {mark ? (
        <span className="font-sans font-normal normal-case tracking-normal"> · {mark}</span>
      ) : null}
    </label>
  );
}

export function ErrorLine({ message, hint }: { message: string; hint?: string }) {
  return (
    <p className="text-sm" role="alert">
      <span className="text-[color:var(--blood-text)]">{message}</span>
      {hint ? <span className="text-muted"> {hint}</span> : null}
    </p>
  );
}

export function ModelCheckWarnings({ roles, pins }: { roles: ModelRoles; pins: DeadPin[] }) {
  const defaults = picksForTier("medium");
  return pins.filter(pin => {
    const pick = parseRolePick(roles[pin.role] || defaults[pin.role]);
    return pick?.provider === pin.provider && pick.id === pin.id;
  }).map(pin => <ErrorLine key={`${pin.role}:${pin.provider}:${pin.id}`} message={`${ROLE_LABELS[pin.role]}: ${pin.id} could not be checked for this role.`} hint="Test the provider key again, or choose another model in Custom." />);
}

function roleFallback(role: RoleKey, value: string): { name: string; option: RoleOption | null } {
  const pick = parseRolePick(value);
  if (pick) {
    const row = presetByPick(role, pick.provider, pick.id);
    const name = row ? presetDisplayName(row) : pick.id;
    return { name, option: { id: pick.id, name, price: null, provider: pick.provider } };
  }
  const row = presetFor(role);
  return { name: row ? presetDisplayName(row) : "Default", option: null };
}

const QUALITY_OPTIONS: Array<{ value: QualityPreset; label: string }> = [
  ...QUALITY_TIERS.map((tier) => ({ value: tier as QualityPreset, label: QUALITY_LABELS[tier] })),
  { value: "custom", label: "Custom" },
];

export function QualityPresetBar({
  value,
  onChange,
  includeCustom = true,
}: {
  value: QualityPreset;
  onChange: (preset: QualityPreset) => void;
  includeCustom?: boolean;
}) {
  return (
    <div>
      <label className="sr-only" htmlFor="quality-preset">Quality</label>
      <Select id="quality-preset" value={value} options={includeCustom ? QUALITY_OPTIONS : QUALITY_OPTIONS.filter(option => option.value !== "custom")} onChange={(next) => onChange(next as QualityPreset)} />
    </div>
  );
}

function providerOptionsFor(role: RoleKey): Array<{ value: string; label: string }> {
  // A text role is offered only by providers that list a model for it; the others offer any provider.
  const kinds = isTextRole(role) ? PROVIDER_KINDS.filter((kind) => providerPresets().some((row) => row.role === role && row.provider === kind)) : PROVIDER_KINDS;
  return kinds.map((kind) => ({ value: kind, label: PROVIDER_LABELS[kind] ?? kind }));
}

function roleModelRef(value: string): string {
  return parseRolePick(value)?.id ?? "";
}

function faceFix(role: RoleKey, options: RoleOption[], value: string): string | null {
  if (!roleTakesFaces(role) || options.length === 0) return null;
  const known = options.filter((row) => row.faceCapable !== undefined);
  if (known.length === 0) return null;
  if (!known.some((row) => row.faceCapable)) return "This role needs a model that accepts faces.";
  const selected = options.find((row) => optionValue(row) === value);
  if (selected?.faceCapable === false) return "This model cannot take real faces. Pick one that can.";
  return null;
}

export function RoleSelects({
  lists,
  roles,
  loading,
  disabled,
  mode = "catalog",
  showDefaultNames = false,
  onChange,
}: {
  lists: RoleLists;
  roles: ModelRoles;
  loading: boolean;
  disabled?: boolean;
  mode?: "catalog" | "custom";
  showDefaultNames?: boolean;
  onChange: (key: RoleKey, id: string) => void;
}) {
  const [providerDrafts, setProviderDrafts] = useState<Partial<Record<RoleKey, ProviderKind>>>({});
  if (loading) {
    return (
      <div className="flex flex-col gap-4">
        {ROLE_FIELDS.map((row) => (
          <div key={row.key} className="skeleton cut-sm h-11" />
        ))}
      </div>
    );
  }

  if (mode === "custom") {
    return (
      <div className="flex flex-col gap-4">
        <p className="text-sm text-muted">Choose a listed model or paste a model id from the provider. Use owner/name or owner/name:version.</p>
        {ROLE_FIELDS.map((row) => {
          const provider = parseRolePick(roles[row.key])?.provider ?? providerDrafts[row.key] ?? defaultProviderFor(row.key);
          const modelRef = roleModelRef(roles[row.key]);
          const providers = providerOptionsFor(row.key);
          const options = (lists[row.key] ?? []).filter(option => option.provider === provider);
          const exact = options.some(option => option.id === modelRef);
          const matches = options.filter(option => exact || !modelRef || `${option.name} ${option.id}`.toLowerCase().includes(modelRef.toLowerCase()));
          const suggestions = matches.length ? matches : options;
          return (
            <div key={row.key} className="flex flex-col gap-2">
              <FieldLabel htmlFor={`role-${row.key}`}>{row.label}</FieldLabel>
              {showDefaultNames && !modelRef ? <p className="font-mono text-muted">{roleFallback(row.key, "").name}</p> : null}
              <div className="flex flex-col gap-2 sm:flex-row sm:items-stretch">
                <div className="sm:w-44 sm:shrink-0">
                  <label htmlFor={`role-provider-${row.key}`} className="sr-only">
                    {row.label} provider
                  </label>
                  <Select
                    id={`role-provider-${row.key}`}
                    value={provider}
                    disabled={disabled || providers.length < 2}
                    options={providers}
                    onChange={(next) => {
                      setProviderDrafts(current => ({ ...current, [row.key]: next }));
                      const first = (lists[row.key] ?? []).find(option => option.provider === next);
                      const preset = presetFor(row.key, next);
                      onChange(row.key, first || preset ? encodeRolePick(next, first?.id ?? (preset ? listedPresetId(preset) : "")) : "");
                    }}
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <Select
                    id={`role-${row.key}`}
                    ariaLabel={row.label}
                    disabled={disabled}
                    emptyLabel="owner/name or owner/name:version"
                    value={modelRef}
                    inputValue={modelRef}
                    mono
                    options={suggestions.map(option => ({ value: option.id, label: `${option.name} · ${option.id}` }))}
                    onChange={id => onChange(row.key, encodeRolePick(provider, id))}
                    onInputChange={(text) => {
                      setProviderDrafts(current => ({ ...current, [row.key]: provider }));
                      const raw = text.trim();
                      if (!raw) {
                        onChange(row.key, "");
                        return;
                      }
                      const pasted = parseRolePick(raw);
                      // A pick pasted with a provider in front (replicate:, fal:, or an installed extension's id) keeps that provider.
                      if (pasted && PROVIDER_KINDS.some((id) => raw.startsWith(`${id}:`))) {
                        onChange(row.key, encodeRolePick(pasted.provider, pasted.id));
                        return;
                      }
                      onChange(row.key, encodeRolePick(provider, raw));
                    }}
                  />
                  {!options.length ? <p className="mt-1 text-sm text-muted">No checked models for this provider and role. Test its key in Keys to refresh the list.</p> : null}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {ROLE_FIELDS.map((row) => {
        const options = lists[row.key] ?? [];
        const fallback = roleFallback(row.key, roles[row.key]);
        const value = roles[row.key];
        const inList = options.some((opt) => optionValue(opt) === value);
        const selectOptions = options.length > 0 && !inList && fallback.option ? [fallback.option, ...options] : options;
        const note = faceFix(row.key, selectOptions, value);
        return (
          <div key={row.key}>
            <FieldLabel htmlFor={`role-${row.key}`}>{row.label}</FieldLabel>
            {selectOptions.length === 0 ? (
              <div>
                <p className="font-mono text-sm">{fallback.name}</p>
                <p className="mt-1 text-sm text-muted">Add a key to change models</p>
              </div>
            ) : (
              <>
                <Select
                  id={`role-${row.key}`}
                  value={value}
                  disabled={disabled}
                  emptyLabel="Select"
                  mono
                  options={selectOptions.map((opt) => ({ value: optionValue(opt), label: optionLabel(opt) }))}
                  onChange={(next) => onChange(row.key, next)}
                />
                {note ? <p className="mt-1 text-sm text-muted">{note}</p> : null}
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}
