"use client";

import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

/** An area of a picture, as fractions of its width and height from the top left. */
export type Box = { x: number; y: number; w: number; h: number };

export const pct = (n: number) => Math.round(n * 100);

/**
 * Drag a box over a picture. One way to mark an area, used wherever Riff asks for one (Improve in Create, Fix an area in the
 * Editor), so it behaves the same everywhere. Put `stage` and `handlers` on the element that holds the picture.
 */
export function useMarkedArea(marking: boolean, initial: Box | null = null) {
  const [box, setBox] = useState<Box | null>(initial);
  const stage = useRef<HTMLDivElement | null>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  function point(event: ReactPointerEvent<HTMLDivElement>) {
    const rect = stage.current!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)), y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)) };
  }
  const handlers = {
    onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
      if (!marking) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = point(event);
      setBox({ ...drag.current, w: 0, h: 0 });
    },
    onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
      if (!drag.current) return;
      const p = point(event), s = drag.current;
      setBox({ x: Math.min(s.x, p.x), y: Math.min(s.y, p.y), w: Math.abs(p.x - s.x), h: Math.abs(p.y - s.y) });
    },
    onPointerUp() {
      drag.current = null;
      // A tap is not an area.
      setBox(current => (current && current.w >= 0.02 && current.h >= 0.02 ? current : null));
    },
    onPointerCancel() { handlers.onPointerUp(); },
  };
  function nudge(key: keyof Box, value: number) {
    setBox(current => {
      const next = { ...(current ?? { x: 0.3, y: 0.3, w: 0.4, h: 0.4 }), [key]: value / 100 };
      next.w = Math.min(next.w, 1 - next.x); next.h = Math.min(next.h, 1 - next.y);
      return next;
    });
  }
  return { box, setBox, stage, handlers, nudge };
}

/** The marked box drawn over the picture. `quiet`: a dashed outline that leaves the rest of the picture as it is (an edit at work). */
export function AreaBox({ box, quiet = false }: { box: Box; quiet?: boolean }) {
  return <div className={quiet ? "improve-box improve-box-quiet" : "improve-box"} style={{ left: `${pct(box.x)}%`, top: `${pct(box.y)}%`, width: `${pct(box.w)}%`, height: `${pct(box.h)}%` }} aria-hidden="true" />;
}

/** Under the picture: what is marked, Clear area, and the sliders for fine adjustment behind a closed line. */
export function AreaControls({ box, onClear, onNudge }: { box: Box | null; onClear: () => void; onNudge: (key: keyof Box, value: number) => void }) {
  return <>
    <div className="harness-actions">
      <p className="text-sm" role="status">{box ? `Area: ${pct(box.w)}% wide, ${pct(box.h)}% tall.` : "No area marked yet."}</p>
      {box ? <button type="button" className="btn-quiet min-h-11" onClick={onClear}>Clear area</button> : null}
    </div>
    <details className="improve-adjust">
      <summary className="btn-quiet min-h-11">Set the area with sliders</summary>
      <fieldset className="batch-grid" aria-label="Area to change">
        {(["x", "y", "w", "h"] as const).map(k => (
          <label key={k} className="grid gap-1 text-sm">{({ x: "Left", y: "Top", w: "Width", h: "Height" })[k]} · {box ? pct(box[k]) : 0}%
            <input type="range" min={0} max={100} step={1} value={box ? pct(box[k]) : 0} aria-label={({ x: "Area left", y: "Area top", w: "Area width", h: "Area height" })[k]} onChange={e => onNudge(k, Number(e.target.value))} />
          </label>
        ))}
      </fieldset>
    </details>
  </>;
}
