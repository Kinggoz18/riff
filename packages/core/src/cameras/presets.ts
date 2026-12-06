import { invalidInput, RiffError } from "../errors.js";

export const CAMERA_PRESETS: readonly { id: string; label: string; phrase: string }[] = [
  { id: "static", label: "Static", phrase: "camera holds still" },
  { id: "push-in", label: "Push in", phrase: "slow push in" },
  { id: "pull-out", label: "Pull out", phrase: "slow pull out" },
  { id: "orbit-left", label: "Orbit left", phrase: "orbit left" },
  { id: "orbit-right", label: "Orbit right", phrase: "orbit right" },
  { id: "crane-up", label: "Crane up", phrase: "crane up" },
  { id: "crane-down", label: "Crane down", phrase: "crane down" },
  { id: "tilt-up", label: "Tilt up", phrase: "tilt up" },
  { id: "pan-left", label: "Pan left", phrase: "pan left" },
  { id: "pan-right", label: "Pan right", phrase: "pan right" },
  { id: "handheld", label: "Handheld", phrase: "handheld" },
  { id: "handheld-subtle", label: "Handheld, subtle", phrase: "subtle handheld, slight natural drift" },
  { id: "phone-vertical", label: "Phone, vertical", phrase: "casual vertical framing, handheld at arm's length" },
  { id: "dolly-zoom", label: "Dolly zoom", phrase: "dolly zoom" },
  { id: "top-down", label: "Top down", phrase: "top down" },
];

const PHRASE_BY_ID = new Map(CAMERA_PRESETS.map((row) => [row.id, row.phrase]));

function assertCameraPresets(): void {
  const ids = new Set<string>();
  for (const row of CAMERA_PRESETS) {
    if (!row.id.trim() || !row.label.trim() || !row.phrase.trim() || ids.has(row.id)) {
      throw new RiffError("internal", "A camera preset is not valid.", "Fix the preset file and restart.");
    }
    ids.add(row.id);
  }
}
assertCameraPresets();

export function cameraPhrase(id: string | null): string | null {
  if (!id) return null;
  return PHRASE_BY_ID.get(id) ?? null;
}

/**
 * The longest prompt a model takes: its own limit when its schema lists one, larger or smaller than Riff's, so additions (the
 * layout words, the motion line) are not cut to fit a number that model never had. Riff's own caps limit what a person types,
 * and are the fallback for a model that lists no limit.
 */
export function cameraCap(schemaMax: number | null | undefined, fallback: number): number {
  if (typeof schemaMax === "number" && Number.isFinite(schemaMax) && schemaMax > 0) return Math.floor(schemaMax);
  return fallback;
}

export function applyCamera(prompt: string, id: string | null, cap = 1000): string {
  const phrase = cameraPhrase(id);
  if (!phrase) return prompt;
  let base = prompt;
  for (const row of CAMERA_PRESETS) {
    const old = `. ${row.phrase}`;
    if (base.endsWith(old)) {
      base = base.slice(0, -old.length);
      break;
    }
  }
  const suffix = `. ${phrase}`;
  const next = `${base}${suffix}`;
  if (next.length <= cap) return next;
  throw invalidInput("The prompt is too long for this camera move.", "Shorten it and try again.");
}
