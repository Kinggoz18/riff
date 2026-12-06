"use client";

import { STYLE_PACKS, stylePack } from "@riff/core";

export function StylePick({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (id: string | null) => void;
}) {
  return (
    <div>
      <p className="label mb-2 text-xs text-muted" id="avatar-style-label">
        Style <span className="normal-case">· optional</span>
      </p>
      <div className="camera-scroller min-w-0" role="group" aria-labelledby="avatar-style-label">
        <div className={value === null ? "pack-tile pack-tile-on cut-sm" : "pack-tile cut-sm"}>
          <button
            type="button"
            className="block w-full min-h-11 text-left"
            aria-label="No style"
            aria-pressed={value === null}
            onClick={() => onChange(null)}
          >
            <span className="block aspect-video w-full bg-surface-2" aria-hidden="true" />
            <span className="label mt-2 block text-[11px]">No style</span>
            <span className="mt-1 block text-xs text-muted">Keep the look open. The photo and traits set it.</span>
          </button>
        </div>
        {STYLE_PACKS.map((row) => {
          const selected = value === row.id;
          const thumb = stylePack(row.id)?.cover;
          return (
            <div key={row.id} className={selected ? "pack-tile pack-tile-on cut-sm" : "pack-tile cut-sm"}>
              <button
                type="button"
                className="block w-full min-h-11 text-left"
                aria-label={row.label}
                aria-pressed={selected}
                onClick={() => onChange(row.id)}
              >
                <span className="block aspect-video w-full bg-surface-2">
                  {thumb ? <img loading="lazy" src={thumb} alt="" className="h-full w-full object-contain" /> : null}
                </span>
                <span className="label mt-2 block text-[11px]">{row.label}</span>
                <span className="mt-1 block text-xs text-muted">{row.phrase}</span>
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
