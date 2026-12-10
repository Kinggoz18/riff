"use client";
import { FieldLabel } from "./fields";
import { Select } from "./select";

/**
 * The size a model makes, chosen from the sizes its own schema lists. Create, Home and Improve all use this one control, so
 * the sizes, their order and the words are the same everywhere. A saved size the model does not list is shown as such,
 * so it is never silently swapped.
 */
export function SizeSelect({ id, label, sizes, value, onChange, disabled = false }: {
  id: string;
  label: string;
  sizes: readonly string[];
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  if (!sizes.length) return <p className="text-sm text-muted" data-size-select="model">{label} · Model default</p>;
  const options = [...(!sizes.includes(value) ? [{ value, label: `Saved ${value} · unavailable` }] : []), ...sizes.map(size => ({ value: size, label: size }))];
  return <div data-size-select="">
    <FieldLabel htmlFor={id}>{label}</FieldLabel>
    <Select id={id} value={value} options={options} onChange={onChange} disabled={disabled} />
  </div>;
}

/** The size to send and price: the one chosen when the model lists it, else the model's own default. */
export function fittedSize(sizes: readonly string[], value: string | undefined, fallback: string): string {
  return value && sizes.includes(value) ? value : fallback;
}
