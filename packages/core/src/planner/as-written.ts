import type { ShotSpec } from "../harness/spec.js";

/** Part of every heading and every place, so shared by places that have nothing else in common. */
const NOT_A_PLACE = new Set(["the", "and", "from", "with", "into", "near", "int", "ext", "interior", "exterior", "scene", "setting", "same", "later", "continuous", "moments", "years", "ago", "day", "night", "dawn", "sunrise", "morning", "noon", "midday", "afternoon", "evening", "dusk", "sunset", "midnight"]);
const HALF = 0.5;

/** The words that carry a text, each cut to its stem: "reeds" and "reed" are one word. What somebody says is left out. */
const wordsOf = (text: string, least: number, without: ReadonlySet<string> = new Set()): Set<string> => new Set(
  (text.toLowerCase().replace(/["“][^"”\n]*["”]/g, " ").match(/\p{L}+/gu) ?? []).filter((word) => word.length >= least && !without.has(word)).map((word) => word.replace(/(?<=\p{L}{3})(?:ing|ed|es|s)$/u, "").slice(0, 6)));
const placeWords = (text: string) => wordsOf(text, 3, NOT_A_PLACE);
const heldBy = (some: ReadonlySet<string>, all: ReadonlySet<string>) => [...some].filter((word) => all.has(word)).length / some.size;

/** Where a shot's words say it is: a script's heading ("Exterior, pond, night."), and a "Setting:" line. */
const placesSaid = (words: string): string[] => [
  /^\s*(?:(?:int|ext|interior|exterior)\b[\s.,:/–-]*)+([^.\n]*)/i.exec(words)?.[1],
  /(?:^|[\s.])Setting: ([^\n]*?)(?=\s(?:Scene lighting|Lighting|Mood|Scene|Sound|Props): |\n|$)/.exec(words)?.[1],
].filter((text): text is string => Boolean(text?.trim()));

/** Whether a shot's words say it is somewhere else than this place. Words that name no place say nothing against it. */
export function saysElsewhere(words: string, place: string): boolean {
  const kept = placeWords(place), said = placesSaid(words).map(placeWords).filter((set) => set.size);
  return kept.size > 0 && said.length > 0 && !said.some((set) => (set.size < kept.size ? heldBy(set, kept) : heldBy(kept, set)) >= HALF);
}

const lightSaid = (words: string) => /\b(?:Scene lighting|Lighting): ([^\n]*)/.exec(words)?.[1] ?? "";

/** Whether words still tell what a plan had happen. The names in it are left out: another scene with the same people is another scene. */
export function stillTells(words: string, actions: readonly string[], people: readonly string[] = []): boolean {
  const planned = wordsOf(actions.join(" "), 4, new Set(people.flatMap((name) => name.toLowerCase().match(/\p{L}+/gu) ?? [])));
  return planned.size < 4 || heldBy(planned, wordsOf(words, 4)) >= HALF;
}

/**
 * What a plan keeps beside a shot's words, as far as the words as they are now still hold it. The words are all that a person or an
 * app sees and changes, so they are what the shot is: rewritten from a mountain top to a boy running into a pond, a shot was still
 * sent the mountain, the red parasol that stood on it and the sound of paws on rock, and the parasol stood beside the boy's father.
 * Words that are only touched up keep all of it, and nothing is deleted: words put back as they were bring it back.
 */
export function specAsWritten<S extends Partial<ShotSpec>>(spec: S, words: string): S {
  const { setting, light, beats, purpose, shotType, camera, sound, ...rest } = spec;
  const elsewhere = Boolean(setting && saysElsewhere(words, setting));
  const lit = lightSaid(words), darker = Boolean(light && lit && heldBy(wordsOf(light, 4), wordsOf(lit, 4)) < HALF);
  const other = !stillTells(words, beats?.length ? beats : (spec.angles ?? []).map((angle) => angle.action), (spec.subjects ?? []).map((row) => row.label));
  if (!elsewhere && !darker && !other) return spec;
  const { sfx, ...heard } = sound ?? {};
  return {
    ...rest,
    ...(setting && !elsewhere ? { setting } : {}), ...(light && !elsewhere && !darker ? { light } : {}),
    ...(other ? { beats: [], camera: { motion: "static", open: true, ...(camera?.presetId ? { presetId: camera.presetId } : {}) } } : { ...(beats ? { beats } : {}), ...(purpose ? { purpose } : {}), ...(shotType ? { shotType } : {}), ...(camera ? { camera } : {}) }),
    ...(sound ? { sound: { ...heard, ...(sfx && !other ? { sfx } : {}) } } : {}),
  } as unknown as S;
}

/** A shot as its words now have it (`specAsWritten`), for everything that is made or checked from it. */
export function shotAsWritten<T extends { prompt: string; spec?: Partial<ShotSpec> | undefined }>(shot: T): T {
  const spec = shot.spec && specAsWritten(shot.spec, shot.prompt);
  return spec === shot.spec ? shot : { ...shot, spec };
}
