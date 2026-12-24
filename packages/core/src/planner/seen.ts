import type { CastItem } from "../harness/memory.js";

/**
 * What a cast member's own picture shows, in words. A video model that takes no pictures of people meets them in a clip's first
 * frame, and their names are never sent to it (a model refuses or redraws a name it knows). In one settled view "the first
 * character" is plain enough. In a fight cut between nine angles it is not: a close-up of one man's eyes came back with the
 * other man's face. So for a film shot that way the pictures are looked at once, side by side, and each one in them is called by
 * what sets them apart.
 */
export type Seen = { /** What picks them out at a glance: "the white-haired man". */ short: string; /** Hair, face, clothes and what they carry, in a line. */ look: string; /** The picture it was read from. */ of: string };

export const CAST_SEEN_PROMPT =
  'Each picture shows one character of the same story (a picture may show them more than once). Reply with JSON only: {"people":[{"short":"two to four words that tell this one from all the others at a glance, by what shows from far off such as hair, build or the main colour they wear, ending in what they are: the white-haired man, the red-scarfed girl, the one-eyed robot","look":"one line a camera can match: hair, face, every piece of clothing with its colour, and what they carry"}]}, one for each picture, in the order given. ' +
  "Describe only what is visible. Never name a character, the series, the artist or the style. Ignore the background.";

const plain = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().replace(/[.\s]+$/, "").slice(0, max) : "");

/** What the reply says of each picture, in their order; null for one it says nothing useful of. */
export function parseSeen(text: string, of: readonly string[]): Array<Seen | null> {
  const start = text.indexOf("{"), end = text.lastIndexOf("}");
  let rows: unknown[] = [];
  try { const rec = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>; rows = Array.isArray(rec.people) ? rec.people : [rec]; } catch { /* nothing to read */ }
  return of.map((id, i) => {
    const rec = (rows[i] && typeof rows[i] === "object" ? rows[i] : {}) as Record<string, unknown>;
    const said = plain(rec.short, 60), look = plain(rec.look, 260);
    const short = said ? `the ${said.replace(/^(?:the|an?)\s+/i, "")}` : "";
    return short && look ? { short, look, of: id } : null;
  });
}

/** What each person is called where their name is not sent, by name. Two who would share the words keep none of them. */
export function seenLabels(cast: ReadonlyArray<Pick<CastItem, "name" | "seen">>): Map<string, string> {
  const rows = cast.flatMap((item) => (item.seen ? [[item.name.trim().toLowerCase(), item.seen.short] as const] : []));
  return new Map(rows.filter(([, short]) => rows.filter((row) => row[1].toLowerCase() === short.toLowerCase()).length === 1));
}

/** Told to the planner, so an angle that shows an eye, a sleeve or a blade names the one that is really there. */
export function seenLine(cast: ReadonlyArray<Pick<CastItem, "name" | "seen">>): string {
  const rows = cast.flatMap((item) => (item.seen ? [`${item.name}: ${item.seen.look}`] : []));
  return rows.length ? `What their pictures show, which is how everyone looks whatever the text says. Where an angle shows only a part of someone, name that part as it is here: ${rows.join("; ")}.` : "";
}
