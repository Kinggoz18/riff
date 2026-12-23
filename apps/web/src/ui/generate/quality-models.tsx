"use client";

import { modelLabel, overrideRoleValue, parseRolePick, providerPresets, QUALITY_LABELS, QUALITY_TIERS, type ModelOverride, type QualityTier } from "@riff/core";
import { useState } from "react";
import { deployment } from "@/brand";
import { FieldLabel } from "@/ui/fields";
import { keyLine } from "@/ui/key-line";
import { Select } from "@/ui/select";
import { LockedModels, modelTiers, shownTier, tierOverride, useOpenModels, type OverrideRole } from "./model-controls";

/** What free generations can be used for: the note about them has nothing to say of an edit. */
const FREE_ROLES: readonly OverrideRole[] = ["videoPreview", "image", "imageEdit"];

/** One kind of work whose model is chosen: `value` is the choice made for it, null while it follows `standing`, the default. */
export type ModelRow = { role: OverrideRole; label: string; standing: string; value: ModelOverride | null };
export type ModelPicks = Partial<Record<OverrideRole, ModelOverride | null>>;

const current = (row: ModelRow) => (row.value ? overrideRoleValue(row.value) : row.standing);
/** A model's name as the lists show it, also for one they do not list for this role. */
function nameOf(role: OverrideRole, value: string): string {
  const pick = parseRolePick(value);
  if (!pick) return "";
  const preset = providerPresets().find((row) => row.role === role && row.provider === pick.provider && row.id === pick.id);
  return modelLabel(deployment, pick, preset?.name);
}

/**
 * The level these models are on: the one chosen, while the first model is on it; else one they all share, since a model can sit
 * on two; else the first model's own.
 */
function levelOf(rows: ReadonlyArray<ModelRow | undefined>, chosen: QualityTier | null): QualityTier | null {
  const all = rows.filter((row): row is ModelRow => Boolean(row));
  const lead = all[0]!;
  if (chosen && modelTiers(lead.role, current(lead)).includes(chosen)) return chosen;
  const own = shownTier(lead.role, current(lead), null);
  const shared = QUALITY_TIERS.filter((level) => all.every((row) => modelTiers(row.role, current(row)).includes(level)));
  return own && shared.includes(own) ? own : shared[0] ?? own;
}

/** The level and the first row's model in a few words, for the button that opens the choice. The model alone where the level is not known. */
export function modelsLine(rows: readonly [ModelRow, ModelRow?], tier: QualityTier | null): { level: string | null; model: string } {
  const [row] = rows, level = levelOf(rows, tier);
  return { level: level ? QUALITY_LABELS[level] : null, model: nameOf(row.role, current(row)) };
}

const nothing = () => undefined;

/**
 * Quality, and the model each kind of work is made on: the same choice in the Planner (clips and pictures) and in each of the
 * Editor's edits (one model). Quality decides what a run may cost, so it comes first and the lists under it hold only its
 * models. A form shows nothing where there is only one model to use.
 */
export function QualityModels({ id, rows, tier, disabled, note, alone = false, onChange }: {
  id: string;
  /** One row, or two. */
  rows: readonly [ModelRow, ModelRow?];
  /** The level chosen before, for a model that sits on two. */
  tier: QualityTier | null;
  disabled?: boolean;
  note?: string | null;
  /** The choice is all its popup holds: with nothing to choose it says why, where a form would leave it out. */
  alone?: boolean;
  onChange: (picks: ModelPicks, tier: QualityTier | null) => void;
}) {
  const [lead, second] = rows;
  const [chosen, setChosen] = useState<QualityTier | null>(tier);
  const shown = levelOf(rows, chosen);
  const pickOf = (row: ModelRow, next: ModelOverride | null): ModelOverride | null => (next && overrideRoleValue(next) !== row.standing ? next : null);
  const one = (row: ModelRow) => (next: ModelOverride | null) => onChange({ [row.role]: next ? pickOf(row, next) : null }, shown);
  const a = useOpenModels(lead.role, lead.standing, lead.value, one(lead), true, shown);
  const b = useOpenModels((second ?? lead).role, (second ?? lead).standing, (second ?? lead).value, second ? one(second) : nothing, true, shown);
  if (!a.saved) return null;
  const lists = second ? [{ row: lead, ...a }, { row: second, ...b }] : [{ row: lead, ...a }];
  if (lists.every(({ listFor }) => listFor(null).length < 2)) {
    if (!alone) return null;
    return <p role="status">{lists.some(({ listFor }) => listFor(null).length) ? "There is one model to use now." : keyLine("Add a provider key in Settings to choose a model.")}</p>;
  }
  /** A level's model for a row: the one it names, else its first that this person can use. */
  const first = ({ row, listFor, open }: (typeof lists)[number], level: QualityTier): ModelOverride | null => {
    if (shownTier(row.role, row.standing, level) === level && open(row.standing)) return parseRolePick(row.standing) as ModelOverride;
    const named = tierOverride(row.role, level, a.saved!);
    const listed = listFor(level);
    if (named && open(overrideRoleValue(named)) && listed.some((option) => option.value === overrideRoleValue(named))) return named;
    const option = listed.find((item) => open(item.value));
    return option ? (parseRolePick(option.value) as ModelOverride) : null;
  };
  return <div className="quality-models" data-quality-models="">
    <div>
      <p className="label field-label" id={`${id}-quality`}>Quality</p>
      <div className="settings-segments quality-models-levels" role="radiogroup" aria-labelledby={`${id}-quality`}>
        {QUALITY_TIERS.map((level) => <label key={level}>
          <input type="radio" name={`${id}-quality`} checked={shown === level} disabled={disabled || !lists.some((list) => first(list, level))} onChange={() => {
            setChosen(level);
            // A kind of work with no model of its own on this level keeps the one it has.
            onChange(Object.fromEntries(lists.flatMap((list) => { const next = first(list, level); return next ? [[list.row.role, pickOf(list.row, next)]] : []; })), level);
          }} />
          <span>{QUALITY_LABELS[level]}</span>
        </label>)}
      </div>
    </div>
    {lists.map(({ row, models, open }) => {
      const value = current(row);
      const options = models.map((option) => ({ ...option, disabled: !open(option.value) }));
      return <div key={row.role}>
        <FieldLabel htmlFor={`${id}-${row.role}`}>{row.label}</FieldLabel>
        <Select id={`${id}-${row.role}`} ariaLabel={row.label} value={value} disabled={disabled}
          options={options.some((option) => option.value === value) ? options : [{ value, label: nameOf(row.role, value), disabled: !open(value) }, ...options]}
          onChange={(next) => { const pick = parseRolePick(next); if (pick) one(row)({ provider: pick.provider, id: pick.id }); }} />
      </div>;
    })}
    {note ? <p className="text-sm text-muted" role="status">{note}</p> : null}
    {a.lock && FREE_ROLES.includes(lead.role) ? <LockedModels role={lead.role} lock={a.lock} /> : null}
  </div>;
}
