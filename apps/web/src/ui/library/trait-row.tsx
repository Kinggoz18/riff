"use client";

import type { TraitCategory } from "@riff/core";

export function TraitRow({
  category,
  value,
  onChange,
  allowClear = false,
}: {
  category: Pick<TraitCategory, "id" | "label" | "options">;
  value: string | null;
  onChange: (id: string | null) => void;
  allowClear?: boolean;
}) {
  const labelId = `trait-${category.id}`;
  return (
    <div>
      <p className="label mb-2 text-xs text-muted" id={labelId}>
        {category.label}
      </p>
      <div className="camera-scroller min-w-0" role="group" aria-labelledby={labelId}>
        {allowClear ? (
          <button
            type="button"
            className={!value ? "camera-chip camera-chip-on cut-sm label text-xs" : "camera-chip cut-sm label text-xs"}
            aria-pressed={!value}
            onClick={() => onChange(null)}
          >
            From photo
          </button>
        ) : null}
        {category.options.map((row) => {
          const selected = value === row.id;
          return (
            <button
              key={row.id}
              type="button"
              className={selected ? "camera-chip camera-chip-on cut-sm label text-xs" : "camera-chip cut-sm label text-xs"}
              aria-pressed={selected}
              onClick={() => onChange(row.id)}
            >
              {row.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
