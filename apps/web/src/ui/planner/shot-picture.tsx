"use client";
import { keyLine } from "@/ui/key-line";
import type { Shot } from "@riff/core";
import { MediaPreviewButton } from "@/ui/media-preview";
import { StartPicture } from "./start-picture";
import { Versions, type Version } from "./versions";

/** Shot 1 and every hard cut start from their own picture; a continue shot starts from the end of the shot before it. */
export function takesPicture(shot: Pick<Shot, "index" | "cut">): boolean {
  return shot.index === 0 || shot.cut === "hard";
}

/** Avatars keep their own look: a shot with one is pictured from its avatars and setting, without a style. */
export const hasAvatar = (shot: Pick<Shot, "references">) => shot.references.some((use) => use.source.type === "avatar");

function Still({ assetId, name }: { assetId: string; name: string }) {
  return <MediaPreviewButton assetId={assetId} name={name} className="block w-full max-w-sm">
    <img src={`/api/media/${assetId}?poster=1`} alt={name} className="aspect-video w-full border border-line object-cover" />
  </MediaPreviewButton>;
}

/**
 * The Picture view of one shot. A hard cut shows the picture its clip starts from, with every take it has made.
 * A continue shot shows where it picks up from, and an optional preview that is never sent as a start frame.
 */
export function ShotPicture({ shot, prev, prevLastAssetId, versions, working, canImage, disabled, busyKey = null, onMake, onPreview, onUse }: {
  shot: Shot;
  prev: Shot | null;
  prevLastAssetId: string | null;
  /** Every picture version, oldest first; the one in use is the shot's start picture. */
  versions: Version[];
  working: boolean;
  canImage: boolean;
  disabled: boolean;
  /** The picture version being put in use while it is saved; its button says so. */
  busyKey?: string | null;
  onMake: () => void;
  onPreview: () => void;
  onUse: (assetId: string | null) => void;
}) {
  const number = shot.index + 1;
  if (!takesPicture(shot)) {
    const from = prevLastAssetId ?? prev?.startImageAssetId ?? prev?.previewAssetId ?? null;
    return <div className="mt-4 grid min-w-0 gap-4" data-shot-picture="continue">
      <div>
        <p className="label text-xs">Continues from shot {shot.index}</p>
        <p className="mt-1 text-sm text-muted">This clip starts from the last frame of shot {shot.index}{prevLastAssetId ? "." : ", once that shot is rendered."}</p>
      </div>
      {from ? <Still assetId={from} name={`Shot ${shot.index}`} /> : <p className="text-sm text-muted">Shot {shot.index} has no picture yet.</p>}
      <div>
        <p className="label text-xs text-muted">Preview</p>
        {shot.previewAssetId ? <div className="mt-2 grid gap-2"><Still assetId={shot.previewAssetId} name={`Shot ${number} preview`} /><p className="text-sm text-muted">Preview only. The clip starts from the end of shot {shot.index}.</p></div> : <p className="mt-1 text-sm text-muted">No preview yet.</p>}
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className="btn-outline cut label min-h-11 px-4 text-xs" disabled={disabled || working || !canImage || !(prev?.startImageAssetId ?? prev?.previewAssetId) || !shot.prompt.trim()} onClick={onPreview}>{shot.previewAssetId ? "Make preview again" : "Make preview"}</button>
        </div>
        {working ? <p className="mt-2 text-sm" role="status">Making your preview…</p> : null}
      </div>
      <div>
        <p className="label text-xs text-muted">Start from a picture instead</p>
        <StartPicture assetId={null} disabled={disabled} onChange={(assetId) => { if (assetId) onUse(assetId); }} />
      </div>
    </div>;
  }
  return <div className="mt-4 grid min-w-0 gap-4" data-shot-picture="hard">
    <div>
      <p className="label text-xs">{shot.index === 0 ? "First frame" : "Hard cut · first frame"}</p>
      {shot.startImageAssetId ? <div className="mt-2"><Still assetId={shot.startImageAssetId} name={`Shot ${number} picture`} /></div> : <p className="mt-1 text-sm text-muted">No picture yet. This shot starts from text only.</p>}
      {shot.startImageAssetId && shot.spec?.pictureNote?.assetId === shot.startImageAssetId ? <p className="mt-2 text-sm" role="status" data-picture-note="">{shot.spec.pictureNote.note} Make another picture, or improve this one.</p> : null}
    </div>
    <Versions title="Picture versions" versions={versions} disabled={disabled} busyKey={busyKey} onUse={key => onUse(key)} />
    <div className="flex flex-wrap gap-2">
      <button type="button" className="btn-outline cut label min-h-11 px-4 text-xs" disabled={disabled || working || !canImage || !shot.prompt.trim()} onClick={onMake}>{shot.startImageAssetId || versions.length ? "Make another picture" : "Make picture"}</button>
    </div>
    {working ? <p className="text-sm" role="status">Making your picture…</p> : null}
    {!canImage ? <p className="text-sm text-muted">{keyLine("Add an image key in Settings to make pictures.")}</p> : null}
    {hasAvatar(shot) ? <p className="text-sm text-muted" data-avatar-picture="">Made from the avatars and the shot’s scene picture, with no style, so it keeps their look. The clip then starts from this picture.</p> : null}
    <StartPicture assetId={shot.startImageAssetId} disabled={disabled} onChange={onUse} />
  </div>;
}
