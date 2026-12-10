"use client";

import { MediaPreviewButton } from "@/ui/media-preview";

/** One version of a shot's picture or clip: the first one, a new take, or an improvement of an earlier version. */
export type Version = { key: string; assetId: string; media: "image" | "video"; label: string; note?: string; inUse: boolean };

/**
 * Every version of a shot's picture or clip, oldest first, with the one in use marked. Previous and Next step through them,
 * and Use this version picks one directly. The shot, its cut and the shots that continue from it follow the version in use.
 * `busyKey` names the version being put in use while it is saved; its button says so.
 */
export function Versions({ title, versions, disabled, onUse, busyKey = null }: {
  title: string;
  versions: readonly Version[];
  disabled: boolean;
  onUse: (key: string) => void;
  busyKey?: string | null;
}) {
  if (versions.length < 2) return null;
  const at = versions.findIndex((row) => row.inUse);
  const current = at >= 0 ? versions[at]! : null;
  const step = (by: number) => { const next = versions[(at < 0 ? versions.length - 1 : at) + by]; if (next) onUse(next.key); };
  return (
    <section className="shot-versions" aria-label={title} data-versions="">
      <div className="shot-versions-head">
        <p className="label text-xs">{title} · {versions.length}</p>
        <div className="shot-versions-step" role="group" aria-label={`Step through ${title.toLowerCase()}`}>
          <button type="button" className="btn-quiet min-h-11" disabled={disabled || at <= 0} onClick={() => step(-1)}>Previous</button>
          <span className="text-xs text-muted" aria-live="polite">{current ? `${current.label} in use` : "None in use"}</span>
          <button type="button" className="btn-quiet min-h-11" disabled={disabled || at < 0 || at >= versions.length - 1} onClick={() => step(1)}>Next</button>
        </div>
      </div>
      <ul className="shot-versions-list">
        {versions.map((row) => (
          <li key={row.key} className={row.inUse ? "shot-version shot-version-on" : "shot-version"} data-version={row.key}>
            <MediaPreviewButton assetId={row.assetId} kind={row.media} name={row.label} className="block w-full">
              <img src={`/api/media/${row.assetId}?poster=1`} alt={row.label} className="aspect-video w-full object-cover" />
            </MediaPreviewButton>
            <p className="text-sm">{row.label}</p>
            {row.note ? <p className="shot-version-note text-xs text-muted" title={row.note}>{row.note}</p> : null}
            {row.inUse
              ? <p className="label text-xs" data-in-use="">In use</p>
              : <button type="button" className="btn-outline cut label min-h-11 px-3 text-xs" disabled={disabled} aria-busy={busyKey === row.key || undefined} onClick={() => onUse(row.key)} aria-label={`Use ${row.label}`}>{busyKey === row.key ? "Using…" : "Use this version"}</button>}
          </li>
        ))}
      </ul>
    </section>
  );
}
