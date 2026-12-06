import { invalidInput } from "../errors.js";

/** Off keeps exports byte-for-byte as before. Natural turns on the steps that make mixed-model edits sit together. */
export type FinishMode = "off" | "natural";

export type FinishSteps = {
  loudness: boolean;
  colourMatch: boolean;
  grade: boolean;
  grain: boolean;
  /** Allowed, not forced: deflicker runs on a clip only when its flicker measure trips. */
  deflicker: boolean;
};

export type FinishOptions = { mode: FinishMode; steps?: Partial<FinishSteps> };

export const FINISH_STEP_KEYS = ["loudness", "colourMatch", "grade", "grain", "deflicker"] as const;
export const FINISH_STEP_LABELS: Record<(typeof FINISH_STEP_KEYS)[number], string> = {
  loudness: "Even out loudness",
  colourMatch: "Match colour between clips",
  grade: "Gentle grade",
  grain: "Fine grain",
  deflicker: "Smooth flicker",
};

const NATURAL: FinishSteps = { loudness: true, colourMatch: true, grade: true, grain: true, deflicker: true };
const NONE: FinishSteps = { loudness: false, colourMatch: false, grade: false, grain: false, deflicker: false };

/** The steps an export runs: the mode's set, then any step the person set by hand. */
export function resolveFinish(options: FinishOptions | null | undefined): FinishSteps {
  if (!options) return NONE;
  const base = options.mode === "natural" ? NATURAL : NONE;
  const out = { ...base };
  for (const key of FINISH_STEP_KEYS) {
    const set = options.steps?.[key];
    if (typeof set === "boolean") out[key] = set;
  }
  return out;
}

export function finishIsOn(options: FinishOptions | null | undefined): boolean {
  return Object.values(resolveFinish(options)).some(Boolean);
}

/** Reads a request body or a stored payload. Anything not understood is refused rather than guessed. */
export function parseFinish(raw: unknown): FinishOptions | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "object" || Array.isArray(raw)) throw invalidInput("The finish setting is not valid.", "Choose Off or Natural.");
  const row = raw as Record<string, unknown>;
  if (row.mode !== "off" && row.mode !== "natural") throw invalidInput("The finish setting is not valid.", "Choose Off or Natural.");
  const steps: Partial<FinishSteps> = {};
  if (row.steps !== undefined) {
    if (!row.steps || typeof row.steps !== "object" || Array.isArray(row.steps)) throw invalidInput("The finish steps are not valid.", "Turn each step on or off.");
    for (const key of FINISH_STEP_KEYS) {
      const value = (row.steps as Record<string, unknown>)[key];
      if (value === undefined) continue;
      if (typeof value !== "boolean") throw invalidInput("The finish steps are not valid.", "Turn each step on or off.");
      steps[key] = value;
    }
  }
  const options: FinishOptions = { mode: row.mode, ...(Object.keys(steps).length ? { steps } : {}) };
  return finishIsOn(options) ? options : undefined;
}

/**
 * The finish an export starts from. A photoreal project starts at Natural; every other project, and any choice the person
 * already made, is left alone, so the global default stays Off.
 */
export function defaultFinish(photoreal: boolean, chosen: FinishOptions | null | undefined): FinishOptions | undefined {
  if (chosen) return chosen;
  return photoreal ? { mode: "natural" } : undefined;
}
