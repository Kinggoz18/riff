import type { ReferenceUse } from "../types.js";

/** Moves that are hard to hold for a cheap model. */
export const HARD_CAMERA_IDS: readonly string[] = ["orbit-left", "orbit-right", "dolly-zoom", "crane-up", "crane-down", "handheld"];

export type ComplexityInput = {
  references: ReadonlyArray<Pick<ReferenceUse, "role" | "source" | "characterSource">>;
  cameraPresetId: string | null;
  durationSec: number;
  nativeAudio: boolean;
};

export type Complexity = { score: number; reasons: string[] };

/** Distinct people the shot has to hold: identity references grouped by their original source. */
export function subjectCount(references: ComplexityInput["references"]): number {
  const keys = new Set<string>();
  for (const ref of references) {
    if (ref.role !== "identity") continue;
    keys.add(ref.characterSource ?? `${ref.source.type}:${ref.source.id}`);
  }
  return keys.size;
}

/** One point each: many references, two or more subjects, a hard camera move, a long clip, native sound. Zero to five. */
export function complexityOf(input: ComplexityInput): Complexity {
  const reasons: string[] = [];
  if (input.references.length > 4) reasons.push("more than four references");
  if (subjectCount(input.references) >= 2) reasons.push("two or more people");
  if (input.cameraPresetId && HARD_CAMERA_IDS.includes(input.cameraPresetId)) reasons.push("a hard camera move");
  if (input.durationSec > 8) reasons.push("a long clip");
  if (input.nativeAudio) reasons.push("native sound");
  return { score: reasons.length, reasons };
}
