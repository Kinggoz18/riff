import type { SourceClipLimits } from "../provider/schema.js";
import type { RolePick } from "../router/role.js";
import { RECAST_SOURCE_FALLBACK_MAX_SEC, RECAST_SOURCE_FALLBACK_MIN_SEC } from "./limits.js";
import { recastModelOf } from "./recast-models.js";

/**
 * How long a Recast source clip may be on the Recast model picked, and the longest shot inside it where the model states one.
 * `from` says whether each length is the model's own or Riff's fallback.
 */
export type RecastLengthLimits = {
  minSec: number;
  maxSec: number;
  /** The longest single shot (between two cuts) the model takes; null when it states none. */
  shotMaxSec: number | null;
  from: { min: "model" | "riff"; max: "model" | "riff" };
};

export type RecastLengthIssue = {
  kind: "short" | "long";
  message: string;
  hint: string;
};

type ClipLimits = Pick<SourceClipLimits, "min" | "max" | "totalMax"> & { shotMax?: number | null };

const positive = (value: number | null | undefined): number | null => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null);

/**
 * The source lengths Recast takes on a model: from its schema, then its recorded page (both already in `clip`, see
 * `videoLimitsFromSchema`), then Riff's named fallback only for what the model leaves unsaid.
 *
 * A model Recast runs in one pass (`RecastModel.direct`) is sent the whole clip, so its own longest clip is the longest
 * source. A guided model is sent the clip piece by piece, so its longest clip limits a piece, not the source: the source is
 * held to a total the model states, else to the fallback. The shortest clip and the longest shot hold for either.
 */
export function recastLengthLimits(clip: ClipLimits | null | undefined, pick: Pick<RolePick, "provider" | "id"> | null | undefined): RecastLengthLimits {
  const onePass = recastModelOf(pick)?.direct === true;
  const min = positive(clip?.min);
  const max = onePass ? positive(clip?.max) ?? positive(clip?.totalMax) : positive(clip?.totalMax);
  return {
    minSec: min ?? RECAST_SOURCE_FALLBACK_MIN_SEC,
    maxSec: max ?? RECAST_SOURCE_FALLBACK_MAX_SEC,
    shotMaxSec: positive(clip?.shotMax),
    from: { min: min === null ? "riff" : "model", max: max === null ? "riff" : "model" },
  };
}

const secs = (value: number) => {
  const rounded = Math.round(value * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)} second${rounded === 1 ? "" : "s"}`;
};

/** The words for a trim that has to happen in the Editor, where only text can be shown (the MCP, a server refusal). */
export const RECAST_TRIM_IN_EDITOR_HINT = "Trim it in the Editor, then use the trimmed clip from Assets.";

/** What is wrong with a source clip's known length on this model, or null. The message keeps to the clip; the hint says what to do. */
export function recastLengthIssue(lengthSec: number, limits: RecastLengthLimits): RecastLengthIssue | null {
  if (!(lengthSec > 0)) return null;
  const small = 0.001;
  if (lengthSec < limits.minSec - small) return { kind: "short", message: `Recast needs a clip of at least ${secs(limits.minSec)}; this one is ${secs(lengthSec)}.`, hint: "Use a longer clip." };
  if (lengthSec > limits.maxSec + small) return { kind: "long", message: `Recast takes clips up to ${secs(limits.maxSec)}; this one is ${secs(lengthSec)}.`, hint: "Trim it to the part you want." };
  return null;
}

/** Whether an error's hint sends the person to the Editor to trim (`RECAST_TRIM_IN_EDITOR_HINT`), so a screen can offer the link. */
export function asksEditorTrim(error: { hint?: string | null } | null | undefined): boolean {
  return Boolean(error?.hint?.includes(RECAST_TRIM_IN_EDITOR_HINT));
}

/** The hint with the Editor sentence taken out, for a screen that shows the Editor as a link instead. */
export function withoutEditorTrim(hint: string): string {
  return hint.replace(RECAST_TRIM_IN_EDITOR_HINT, "").trim();
}

/**
 * A model's refusal of the source clip, said plainly, or null when the words are about something else. A model that states a
 * longest shot ("no single shot longer than 15 seconds") checks it itself, after the clip is sent: Riff does not look for
 * cuts. Its refusal names a shot, or a scene or segment, with a length; the number it carries is used, else the model's own
 * recorded limit. Any other refusal about the clip's length becomes one general line. Neither names a provider.
 */
export function recastSourceRefusal(text: string | null | undefined, shotMaxSec: number | null): { message: string; hint: string } | null {
  const words = (text ?? "").toLowerCase();
  if (!words) return null;
  const lengthy = /\b(?:longer|exceed(?:s|ed|ing)?|too long|too short|shorter|max(?:imum)?|min(?:imum)?|at most|at least|duration|length|seconds?|\d+(?:\.\d+)?\s*s)\b/;
  if (/\b(?:shots?|scenes?|segments?|cuts?)\b/.test(words) && lengthy.test(words)) {
    const stated = /(?:longer than|exceeds?|exceeding|max(?:imum)?(?:\s+(?:of|is))?|at most|limit(?:ed)?(?:\s+(?:of|is|to))?|up to|(?:duration|length)\s+(?:of|is))\s*(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds?)\b/.exec(words);
    const limit = stated ? Number(stated[1]) : shotMaxSec;
    return { message: limit ? `One shot in this clip runs longer than ${secs(limit)}.` : "One shot in this clip runs longer than this model takes.", hint: RECAST_TRIM_IN_EDITOR_HINT };
  }
  if (/(?:\b|_)(?:video|clip|source|input)(?:\b|_)/.test(words) && /\b(?:duration|length|too long|too short|longer|shorter|seconds?)\b/.test(words)) {
    return { message: "This clip doesn't suit this model's length rules.", hint: RECAST_TRIM_IN_EDITOR_HINT };
  }
  return null;
}

/** "3 to 30 seconds", for the lines that say what Recast takes. */
export function recastLengthRange(limits: RecastLengthLimits): string {
  return `${Math.round(limits.minSec * 10) / 10} to ${secs(limits.maxSec)}`;
}
