"use client";
import { sizeTierEdge } from "@riff/core";
import { FieldLabel } from "./fields";
import { LockGlyph, Select } from "./select";

/**
 * The size a model makes, chosen from the sizes its own schema lists. Create, Home and Improve all use this one control, so
 * the sizes, their order and the words are the same everywhere. A saved size the model does not list is shown as such,
 * so it is never silently swapped.
 */
export function SizeSelect({ id, label, sizes, value, onChange, disabled = false, free = null }: {
  id: string;
  label: string;
  sizes: readonly string[];
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  /**
   * When this picture would use a free generation: free ones are made up to `upTo`, so a larger size is marked as needing
   * credit, and `locked` says the person has none of their own.
   */
  free?: { upTo: string | null; locked: boolean } | null;
}) {
  if (!sizes.length) return <p className="text-sm text-muted" data-size-select="model">{label} · Model default</p>;
  const limit = free?.upTo ? sizeTierEdge(free.upTo) : null;
  const paid = (size: string) => limit !== null && (sizeTierEdge(size) ?? 0) > limit;
  const options = [...(!sizes.includes(value) ? [{ value, label: `Saved ${value} · unavailable` }] : []),
    ...sizes.map(size => paid(size) ? { value: size, label: `${size} · needs credit`, icon: <LockGlyph decorative /> } : { value: size, label: size })];
  return <div data-size-select="">
    <FieldLabel htmlFor={id}>{label}</FieldLabel>
    <Select id={id} value={value} options={options} onChange={onChange} disabled={disabled} />
    {free?.upTo && sizes.some(paid) ? <p className="create-model-lock mt-1 text-xs text-muted" data-free-size="">
      Free at {free.upTo} · <LockGlyph decorative /> larger sizes {free.locked ? "need" : "use"} credit{free.locked ? <> · <a className="underline underline-offset-2 hover:text-[color:var(--text)]" href="/settings/plan">Add credit</a></> : null}
    </p> : null}
  </div>;
}

/** The size to send and price: the one chosen when the model lists it, else the model's own default. */
export function fittedSize(sizes: readonly string[], value: string | undefined, fallback: string): string {
  return value && sizes.includes(value) ? value : fallback;
}
