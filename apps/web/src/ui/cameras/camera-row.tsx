"use client";

import { CAMERA_PRESETS } from "@riff/core";

export function CameraRow({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (id: string | null) => void;
}) {
  return (
    <div>
      <p className="label mb-2 text-xs text-muted" id="camera-row-label">
        Camera
      </p>
      <div className="camera-scroller min-w-0" role="group" aria-labelledby="camera-row-label">
        {CAMERA_PRESETS.map((row) => {
          const selected = value === row.id;
          return (
            <button
              key={row.id}
              type="button"
              className={selected ? "camera-chip camera-chip-on cut-sm label text-xs" : "camera-chip cut-sm label text-xs"}
              aria-pressed={selected}
              onClick={() => onChange(selected ? null : row.id)}
            >
              {row.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
