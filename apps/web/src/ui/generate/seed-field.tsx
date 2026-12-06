"use client";

import { FieldLabel } from "@/ui/fields";

const MAX_SEED = 2_147_483_646;

/** Empty means a new seed for every take. A number repeats a take's randomness on models that list a seed. */
export function SeedField({ value, onChange, disabled }: { value: string; onChange: (value: string) => void; disabled?: boolean }) {
  return (
    <div>
      <FieldLabel htmlFor="generate-seed">Seed</FieldLabel>
      <div className="flex gap-2">
        <input
          id="generate-seed"
          className="field cut-sm min-w-0 flex-1 font-mono text-sm"
          inputMode="numeric"
          placeholder="New each take"
          value={value}
          disabled={disabled}
          aria-describedby="generate-seed-help"
          onChange={event => {
            const digits = event.target.value.replace(/\D/g, "").slice(0, 10);
            onChange(digits && Number(digits) > MAX_SEED ? String(MAX_SEED) : digits);
          }}
        />
        <button type="button" className="btn-outline cut-sm label inline-flex min-h-11 items-center px-3 text-[11px]" disabled={disabled} onClick={() => onChange(String(Math.floor(Math.random() * MAX_SEED)))}>
          Shuffle
        </button>
        {value ? <button type="button" className="btn-outline cut-sm label inline-flex min-h-11 items-center px-3 text-[11px]" disabled={disabled} onClick={() => onChange("")}>Clear</button> : null}
      </div>
      <p id="generate-seed-help" className="mt-2 text-xs text-muted">Keep a number to repeat a take&apos;s randomness on models that take a seed. Each take records the seed it used.</p>
    </div>
  );
}
