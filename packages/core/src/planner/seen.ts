import { bodyPlanOf, notAPerson } from "../blocking/body-plan.js";
import type { CastItem } from "../harness/memory.js";
import { sexWord, statedSex } from "./person-sex.js";

/**
 * What a cast member's own picture shows, in words. A video model that takes no pictures of people meets them in a clip's first
 * frame, and their names are never sent to it (a model refuses or redraws a name it knows). "The first character" tells it
 * nobody: in a fight cut between nine angles a close-up of one man's eyes came back with the other man's face. So the pictures
 * are looked at once, side by side, and each one in them is called by what sets them apart. Where a film is not cut between
 * angles and its own words already do that (one woman and one man), nobody is looked at.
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

type Named = Pick<CastItem, "name" | "seen"> & Partial<Pick<CastItem, "kind" | "description">>;

/** A name that says who someone is already: "The Driver". */
const isLabel = (name: string): boolean => /^\s*the\s+\p{L}/iu.test(name);
/**
 * Whoever is called by what they are ("Heron", a tall grey heron) has no name to hide: it is the heron. Taken for a name, it was sent
 * as "the first character", and nothing in the words said it was a bird. The look has to say so: a soldier called Wolf is no wolf.
 */
function kindLabel(item: Named, look: string, sex: string | null): string | null {
  const name = item.name.trim().replace(/^an?\s+/i, ""), noun = (name.split(/\s+/).at(-1) ?? "").replace(/[^\p{L}\p{N}-]/gu, "");
  const creature = item.kind === "creature" || notAPerson({ kind: item.kind ?? "person", name: "", description: look });
  if (!look || !noun || (!creature && sex && sex !== "neutral")) return null;
  // The word the look opens on: "a tall grey heron: white neck", and never "a woman with a heron on her sleeve" or "rose cheeks".
  const joins = "with|in|on|of|like|and|who|whose|that|from|has|wearing|carrying|holding", head = String.raw`(?:(?!(?:${joins})\s)[\p{L}-]+,?\s+){0,4}${noun}(?=\s*(?:[,.:;(]|$)|\s+(?:${joins})(?![\p{L}]))`;
  const opens = new RegExp(String.raw`^(?:creature\b[,:]?\s*)?(?:(?:an?|the)\s+)${creature ? "?" : ""}${head}`, "iu").test(look);
  const known = creature && bodyPlanOf({ name: noun, description: "" })?.from.toLowerCase() === noun.toLowerCase();
  return opens || known ? `the ${(/\.\s/.test(name) ? noun : name).toLowerCase()}` : null;
}
/** What someone's own look says they are, in two words, or such a name. Null when it says neither. */
function plainLabel(item: Named): string | null {
  const name = item.name.trim();
  if (isLabel(name)) return `the${name.slice(3)}`;
  const look = item.description?.trim() ?? "", sex = statedSex(look);
  return kindLabel(item, look, sex) ?? (!look || !sex || sex === "neutral" || notAPerson({ kind: item.kind ?? "person", name: "", description: look }) ? null : `the ${sexWord(sex, look)}`);
}

/**
 * What each person is called where their name is not sent, by name: by their picture once it has been looked at, else by what
 * their own look says they are. Two who would share the words keep none of them. `cast` is whoever is there together, and
 * `words` what is said of them: where they already speak of "the man behind the glass", nobody else is "the man".
 */
export function seenLabels(cast: readonly Named[], words = ""): Map<string, string> {
  const taken = (label: string) => new RegExp(`(?<![\\p{L}])${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}])`, "iu").test(words);
  const rows = cast.flatMap((item) => {
    const name = item.name.trim().toLowerCase(), plain = item.seen ? null : plainLabel(item);
    // "The heron" in the words is the Heron itself.
    const own = isLabel(item.name) || plain?.toLowerCase() === `the ${name}`, label = item.seen?.short ?? (plain && (own || !taken(plain)) ? plain : null);
    return label ? [{ name, label, read: Boolean(item.seen) }] : [];
  });
  // "The man" beside "the white-haired man" is either of them; words read from their pictures were chosen side by side.
  const shared = (a: (typeof rows)[number], b: (typeof rows)[number]) => { const [said, other] = [a.label.toLowerCase(), b.label.toLowerCase()]; return said === other || (!a.read && other.endsWith(` ${said.replace(/^the /, "")}`)); };
  return new Map(rows.filter((row) => !rows.some((other) => other !== row && shared(row, other))).map((row) => [row.name, row.label]));
}

/** Told to the planner, so an angle that shows an eye, a sleeve or a blade names the one that is really there. */
export function seenLine(cast: ReadonlyArray<Pick<CastItem, "name" | "seen">>): string {
  const rows = cast.flatMap((item) => (item.seen ? [`${item.name}: ${item.seen.look}`] : []));
  return rows.length ? `What their pictures show, which is how everyone looks whatever the text says. Where an angle shows only a part of someone, name that part as it is here: ${rows.join("; ")}.` : "";
}
