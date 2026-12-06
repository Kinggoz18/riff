import { cameraPhrase } from "../cameras/presets.js";
import { SCENE_LIMITS } from "./spec.js";

/** The words a model gets when it drafts a scene: what happens, who is in it, and the camera, length and shape asked for. */
export function sceneRequestText(opts: { prompt: string; aspect: string; durationSec: number; castNames?: readonly string[]; presetId?: string | null; shotType?: string | null; continuity?: string; /** What each listed cast member's body is, when it is not an ordinary person's (see `castBodyLine`). */ bodies?: string }): string {
  const lines = [`Shot: ${shotWords(opts.prompt)}`];
  // The shot's own words come first: when they name people and none of the listed cast, the list is someone else's.
  const cast = castInWords(shotWords(opts.prompt), opts.castNames ?? []);
  if (cast.length) lines.push(`People or things in it: ${cast.slice(0, SCENE_LIMITS.maxSubjects).join(", ")}. Give each its own stand-in with that exact label.`);
  if (cast.length && opts.bodies?.trim()) lines.push(opts.bodies.trim());
  lines.push("The people and the place are the ones the shot's words name. Anyone they name gets a stand-in with that name; nobody else is added.");
  const move = cameraPhrase(opts.presetId ?? null);
  lines.push(`Camera: ${move ?? "your choice, kept simple"}${opts.shotType ? `, ${opts.shotType.replace("-", " ")} shot` : ""}.`);
  lines.push(`Aspect ratio ${opts.aspect}. Length ${Math.min(SCENE_LIMITS.maxDurationSec, Math.max(SCENE_LIMITS.minDurationSec, opts.durationSec))} seconds.`);
  if (opts.continuity?.trim()) lines.push(opts.continuity.trim());
  return lines.join("\n");
}

const wordIn = (text: string, name: string) => Boolean(name.trim()) && new RegExp(`(?<![\\p{L}\\p{N}])${name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "iu").test(text);

/** Names the words give to people: capitalised words inside a sentence, and one that opens a sentence before a verb of being or doing. */
export function namesInWords(text: string): string[] {
  const inside = [...text.matchAll(/(?<=[\p{Ll},;] )(\p{Lu}\p{Ll}{2,})\b/gu)].map((m) => m[1]!);
  const opening = [...text.matchAll(/(?:^|[.!?]\s+)(\p{Lu}\p{Ll}{2,})(?= (?:and|is|stands?|sits?|walks?|runs?|shoves?|pushes|pulls?|holds?|turns?|looks?|faces?|steps?|falls?|hugs?|says?|grabs?|leans?|kneels?|waits?)\b)/gu)].map((m) => m[1]!);
  return [...new Set([...inside, ...opening])];
}

/**
 * The listed cast a layout is drafted with. A list whose names the words use stays, cut to those the words use when
 * they use any. A list the words ignore while naming other people is dropped: the shot is about those people.
 */
export function castInWords(words: string, castNames: readonly string[]): string[] {
  const used = castNames.filter((name) => wordIn(words, name));
  if (used.length) return used;
  return namesInWords(words).length ? [] : [...castNames];
}

/**
 * Whether a shot carries on in the scene the shot before it set: always when it starts from that shot's last frame;
 * across a cut only when its words name someone who was in it, or name nobody at all. A shot that names other people
 * is a new scene, and takes nothing from the last one.
 */
export function continuesScene(words: string, previousLabels: readonly string[], how: "continue" | "cut"): boolean {
  if (how === "continue") return true;
  if (!previousLabels.length) return true;
  if (previousLabels.some((label) => wordIn(words, label))) return true;
  return namesInWords(shotWords(words)).length === 0;
}

/**
 * The shot's own words, with any earlier request wrapped around them taken off. A draft that is run again from its saved
 * request would otherwise be wrapped twice ("Shot: Shot: ...", the camera, shape and length lines repeated).
 */
export function shotWords(text: string): string {
  let out = text.trim();
  for (;;) {
    const next = out
      .replace(/^Shot:\s*/i, "")
      .replace(/\s*People or things in it: [^\n]*?Give each its own stand-in with that exact label\./g, "")
      .replace(/\s*Camera: (?:your choice, kept simple|[^.\n]{1,120})(?:, [a-z -]+ shot)?\.\s*Aspect ratio \d+:\d+\. Length \d+(?:\.\d+)? seconds\./g, "")
      .replace(/\s*Aspect ratio \d+:\d+\. Length \d+(?:\.\d+)? seconds\./g, "")
      .replace(/\s*Continuity from the shot before, at its end: [^\n]*/g, "")
      .replace(/\s*The people and the place are the ones the shot's words name\.[^\n]*?nobody else is added\./g, "")
      .trim();
    if (next === out) return out;
    out = next;
  }
}
