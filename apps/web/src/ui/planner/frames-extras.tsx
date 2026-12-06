"use client";

import { ANGLE_AZIMUTHS, ANGLE_ELEVATIONS, ANGLE_ZOOMS, type CameraAngle, type Shot } from "@riff/core";
import { useState } from "react";
import { FieldLabel } from "@/ui/fields";
import { Select } from "@/ui/select";
import { takesPicture } from "./shot-picture";

/**
 * More ways to get the frames of one shot: a picture it ends on, another angle on a place already pictured, and two pictures from two models.
 * Making pictures spends, so each one asks first through `onAsk`; the end picture only picks one that already exists.
 */
export function FramesExtras({ shot, next, canImage, disabled, onEnd, onAsk, onMakeEnd }: {
  shot: Shot;
  next: Shot | null;
  canImage: boolean;
  disabled: boolean;
  onEnd: (assetId: string | null) => void;
  onAsk: (ask: { title: string; detail: string; body: Record<string, unknown>; count: number }) => void;
  /** Make an end picture from the start picture. Asks first, with its price. */
  onMakeEnd?: () => void;
}) {
  const [angle, setAngle] = useState<CameraAngle>({ azimuth: "three-quarter-left", elevation: "eye", zoom: "same" });
  const hard = takesPicture(shot);
  const nextPicture = next?.startImageAssetId ?? null;
  return (
    <div className="frames-extras" data-frames-extras="">
      <section aria-label="Ends on">
        <p className="label text-xs text-muted">Ends on</p>
        {shot.endImageAssetId ? <img src={`/api/media/${shot.endImageAssetId}?poster=1`} alt="End picture" className="aspect-video w-full max-w-xs border border-line object-cover" /> : <p className="text-sm text-muted">No end picture. The shot ends where the model takes it.</p>}
        <div className="harness-actions">
          <button type="button" className="btn-outline cut-sm label min-h-11 px-4 text-xs" disabled={disabled || !nextPicture} onClick={() => onEnd(nextPicture)}>{`Use shot ${shot.index + 2}'s picture`}</button>
          {onMakeEnd ? <button type="button" className="btn-outline cut-sm label min-h-11 px-4 text-xs" disabled={disabled || !canImage || !shot.startImageAssetId || Boolean(shot.spec?.blocking)} title={shot.spec?.blocking ? "A blocked shot ends where its layout ends." : !shot.startImageAssetId ? "Make the shot's picture first." : undefined} onClick={onMakeEnd}>Make one from the start picture</button> : null}
          <button type="button" className="btn-quiet" disabled={disabled || !shot.endImageAssetId} onClick={() => onEnd(null)}>Clear end picture</button>
        </div>
        <p className="text-sm text-muted">A model that takes a last frame ends here. One that cannot keeps chaining from the last frame, and the shot says so before anything is spent.</p>
      </section>
      {hard ? (
        <section aria-label="Another angle">
          <p className="label text-xs text-muted">Another angle</p>
          <div className="batch-grid">
            <div><FieldLabel htmlFor="angle-azimuth">Looking from</FieldLabel><Select id="angle-azimuth" ariaLabel="Angle looking from" value={angle.azimuth} options={ANGLE_AZIMUTHS.map(a => ({ value: a.id, label: a.label }))} onChange={value => setAngle(cur => ({ ...cur, azimuth: value as CameraAngle["azimuth"] }))} /></div>
            <div><FieldLabel htmlFor="angle-elevation">Height</FieldLabel><Select id="angle-elevation" ariaLabel="Angle height" value={angle.elevation} options={ANGLE_ELEVATIONS.map(a => ({ value: a.id, label: a.label }))} onChange={value => setAngle(cur => ({ ...cur, elevation: value as CameraAngle["elevation"] }))} /></div>
            <div><FieldLabel htmlFor="angle-zoom">Distance</FieldLabel><Select id="angle-zoom" ariaLabel="Angle distance" value={angle.zoom} options={ANGLE_ZOOMS.map(a => ({ value: a.id, label: a.label }))} onChange={value => setAngle(cur => ({ ...cur, zoom: value as CameraAngle["zoom"] }))} /></div>
          </div>
          <div className="harness-actions">
            <button type="button" className="btn-outline cut-sm label min-h-11 px-4 text-xs" disabled={disabled || !canImage || !shot.prompt.trim()} onClick={() => onAsk({ title: `Another angle for shot ${shot.index + 1}`, detail: "Makes one picture from the nearest earlier picture with this angle, and adds the angle to the shot's words. It becomes the start picture only when you use it.", body: { action: "make-angle", shotId: shot.id, angle }, count: 1 })}>Make another angle</button>
            <button type="button" className="btn-outline cut-sm label min-h-11 px-4 text-xs" disabled={disabled || !canImage || !shot.prompt.trim()} onClick={() => onAsk({ title: `Try 2 models for shot ${shot.index + 1}`, detail: "Makes two pictures, one from each of two image models. Flip between the takes and use the one you like.", body: { action: "make-picture-models", shotId: shot.id }, count: 2 })}>Try 2 models</button>
          </div>
        </section>
      ) : null}
    </div>
  );
}
