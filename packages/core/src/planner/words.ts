import type { PlannedShot } from "./parse.js";

/**
 * A planned shot's own words, piece by piece. Every piece here is told to the model that draws the shot's pictures or makes
 * its clip, so every check and every repair reads all of them: a rule that skipped how the shot opens, or its actions, let
 * through there what it took out of the description.
 */
export type WordPiece = "prompt" | "openState" | "motion" | "blocking" | "endState" | "visual" | `beat:${number}`;

type Worded = Pick<PlannedShot, "prompt" | "openState" | "motion" | "blocking" | "endState" | "visual" | "beats">;

/** The pieces a shot has, in the order they are told: what is seen, how it opens, what happens, how it ends. */
export function wordPieces(shot: Worded): WordPiece[] {
  return ["prompt", "openState", "motion", "blocking", ...(shot.beats ?? []).map((_beat, i): WordPiece => `beat:${i}`), "endState", "visual"];
}

const beatIndex = (piece: WordPiece): number => (piece.startsWith("beat:") ? Number(piece.slice(5)) : -1);

export function pieceText(shot: Worded, piece: WordPiece): string {
  const at = beatIndex(piece);
  return (at >= 0 ? shot.beats?.[at] : shot[piece as Exclude<WordPiece, `beat:${number}`>]) ?? "";
}

/** Puts a piece back. Nothing left takes the piece out; an action taken out is dropped by `settleBeats`, so the others keep their places. */
export function setPiece(shot: Worded, piece: WordPiece, text: string): void {
  const at = beatIndex(piece);
  if (at >= 0) { if (shot.beats) shot.beats = shot.beats.map((beat, i) => (i === at ? text : beat)); return; }
  const key = piece as Exclude<WordPiece, `beat:${number}`>;
  if (text || key === "prompt") shot[key] = text; else delete shot[key];
}

/** The actions still written, once every piece has been read. */
export function settleBeats(shot: Worded): void {
  if (!shot.beats) return;
  const kept = shot.beats.filter((beat) => beat.trim());
  if (kept.length === shot.beats.length) return;
  if (kept.length) shot.beats = kept; else delete shot.beats;
}

/**
 * What a clip is told happens in a shot: its actions in order when it has several, else its one line of motion, else its one
 * action.
 */
export function actionWords(shot: Pick<Worded, "beats" | "motion">): string {
  const beats = (shot.beats ?? []).map((beat) => beat.trim().replace(/[.;\s]+$/, "")).filter(Boolean);
  return beats.length > 1 ? `${beats.join(". ")}.` : shot.motion?.trim() || (beats.length ? `${beats[0]}.` : "");
}

/** A hyphen and a space that never break, as the plain ones. Everything that reads a shot's words knows only those. */
export const plainHyphens = (text: string) => text.replace(/[\u2010\u2011]/g, "-").replace(/[\u00a0\u202f]/g, " ");

/**
 * A planner's reply in plain marks, whatever it is made of: some models write "frame‑left" and "close‑up" with a hyphen that
 * never breaks, and no check knew the size or the side it named. A spoken line keeps its own, since a script's lines are
 * matched to the writer's words.
 */
export function inPlainMarks<T>(value: T): T {
  if (typeof value === "string") return plainHyphens(value) as T;
  if (Array.isArray(value)) return value.map((row) => inPlainMarks(row)) as T;
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, own]) => [key, key === "line" ? own : inPlainMarks(own)])) as T;
}
