"use client";

import { stylePack } from "@riff/core";
import { PriceLine } from "@/ui/price-line";
import { useEstimate } from "@/ui/use-estimate";

export type StylePackTile = {
  id: string;
  label: string;
  phrase: string;
  thumb: string | null;
  assetCount: number;
};

export function StyleRow({
  packs,
  value,
  previewingIds,
  canPreview,
  onChange,
  onMakePreviews,
}: {
  packs: StylePackTile[];
  value: string | null;
  previewingIds: ReadonlySet<string>;
  canPreview: boolean;
  onChange: (id: string | null) => void;
  onMakePreviews: (id: string) => void;
}) {
  const previewEstimate = useEstimate({ kind: "style-previews", packs: 1 });
  return (
    <div>
      <p className="label mb-2 text-xs text-muted" id="style-row-label">
        Style
      </p>
      <div className="camera-scroller min-w-0" role="group" aria-labelledby="style-row-label">
        {packs.map((row) => {
          const thumb = stylePack(row.id)?.cover ?? row.thumb;
          const selected = value === row.id;
          const previewing = previewingIds.has(row.id);
          return (
            <div key={row.id} className={selected ? "pack-tile pack-tile-on cut-sm" : "pack-tile cut-sm"}>
              <button
                type="button"
                className="block w-full min-h-11 text-left"
                aria-label={row.label}
                aria-pressed={selected}
                onClick={() => onChange(selected ? null : row.id)}
              >
                <span className="block aspect-video w-full bg-surface-2">
                  {thumb ? <img loading="lazy" src={thumb} alt="" className="h-full w-full object-contain" onError={(event) => { const cover = stylePack(row.id)?.cover; if (cover && event.currentTarget.getAttribute("src") !== cover) event.currentTarget.src = cover; }} /> : null}
                </span>
                <span className="label mt-2 block text-[11px]">{row.label}</span>
                <span className="mt-1 block text-xs text-muted">{row.phrase}</span>
              </button>
              {row.assetCount === 0 ? (
                <>
                  <button
                    type="button"
                    className="btn-outline cut-sm label inline-flex min-h-11 w-full items-center justify-center px-3 text-[11px]"
                    disabled={previewing || !canPreview}
                    onClick={() => onMakePreviews(row.id)}
                  >
                    Make previews
                  </button>
                  <PriceLine estimate={previewEstimate} />
                </>
              ) : null}
              {previewing ? (
                <p className="text-xs text-muted" role="status">
                  Making the pack…
                </p>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
