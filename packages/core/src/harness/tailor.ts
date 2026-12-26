import { readForName } from "../planner/everyday-names.js";

/**
 * Tailor a Recast direction to fit. Riff's own lines come first and in full, so a direction gets only the room
 * they leave. When the person's direction is longer, Tailor asks a text model, once, to take out what Riff's lines already
 * say and to keep everything else: the person's goal, who replaces whom, every look, place, action and sound detail, and every
 * rule of theirs that Riff does not already state. Nothing is applied until the person accepts it.
 */

export const TAILOR_FAILED_LINE = "Tailor could not shorten it enough. Your direction is unchanged.";

export type TailorOpts = { riffWords: string; maxChars: number; castNames: readonly string[] };

export function tailorSystem(opts: TailorOpts): string {
  const cast = opts.castNames.length ? ` The characters are: ${opts.castNames.join(", ")}.` : "";
  return [
    'Return JSON only: {"prompt":""}.',
    "You shorten a person's direction for a video recast, where the people in a clip are replaced by characters from pictures.",
    "The app already sends the video model the instructions between <app> and </app>, word for word, after the direction:",
    `<app>\n${opts.riffWords}\n</app>`,
    "Rewrite the person's direction so it says only what those instructions do not already say. Take out every sentence or phrase that repeats them, even in other words.",
    "Keep, in the person's own words where you can: their goal; who replaces whom; every detail of looks, clothes, place, action, mood, style or sound; and every rule of theirs the instructions do not already state.",
    "Add nothing new and change no meaning. Keep names, numbers and anything in quotation marks exactly as written. Plain sentences, no headings, lists or markdown.",
    `${cast} The result must be ${opts.maxChars} characters or fewer.`.trim(),
  ].join("\n");
}

export type TailorResult = { prompt: string; changed: boolean; error?: "unreadable" | "long" | "lost" | "invented" };

const quoted = (text: string) => [...text.matchAll(/"([^"\n]{2,})"|“([^”\n]{2,})”/g)].map((m) => (m[1] ?? m[2])!.trim());
const named = (text: string, name: string, cast: readonly string[]) => new RegExp(`(^|[^\\p{L}\\p{N}])${name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|[^\\p{L}\\p{N}])`, "iu").test(readForName(text, name, cast));

/**
 * Read a Tailor answer. It is taken only when it is within the room and shorter than the direction, keeps every character
 * the direction names and every quoted line exactly, and brings in no new names. Otherwise the direction stays as written.
 */
export function parseTailor(text: string, original: string, opts: Pick<TailorOpts, "maxChars" | "castNames">): TailorResult {
  const body = text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, "").replace(/^[\s\S]*?<\/think>/, "").trim();
  let value: unknown;
  try { value = JSON.parse(body); } catch { return { prompt: original, changed: false, error: "unreadable" }; }
  const next = value && typeof value === "object" && typeof (value as { prompt?: unknown }).prompt === "string" ? (value as { prompt: string }).prompt.trim() : "";
  if (!next) return { prompt: original, changed: false, error: "unreadable" };
  if (next.length > opts.maxChars || next.length >= original.trim().length) return { prompt: original, changed: false, error: "long" };
  if (opts.castNames.some((name) => named(original, name, opts.castNames) && !named(next, name, opts.castNames))) return { prompt: original, changed: false, error: "lost" };
  if (quoted(original).some((line) => !next.includes(line))) return { prompt: original, changed: false, error: "lost" };
  const known = new Set([...opts.castNames.flatMap((n) => n.toLowerCase().split(/\s+/)), ...(original.match(/\b[A-Z][a-z]+\b/g) ?? []).map((n) => n.toLowerCase())]);
  const added = (next.match(/\b[A-Z][a-z]+\b/g) ?? []).filter((w) => !known.has(w.toLowerCase()) && !/^(The|A|An|He|She|They|It|His|Her|Their|Then|As|With|In|On|At|Keep|Replace|Both|Each|Only|All|No|Do|Make|Use)$/.test(w));
  if (added.length >= 2) return { prompt: original, changed: false, error: "invented" };
  return { prompt: next, changed: true };
}
