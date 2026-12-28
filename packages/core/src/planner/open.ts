import { readForName } from "./everyday-names.js";
import { samePerson } from "./people.js";

/**
 * A shot's first frame: who is in it, and whether two of them were put on one spot.
 *
 * A shot lists everyone who appears in it, and its start picture was sent all of them. In a shot people come into, the
 * picture then showed them before they arrive: an opening that says "hull empty of figures" drawn with all three thieves,
 * two of them over the sea. And an opening that put two people at the same place in the frame ("Grim stands
 * frame-left, Marella frame-left") came back as one figure with parts of both.
 */

const escaped = (name: string) => name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const names = (text: string, name: string, cast: readonly string[]) => Boolean(name.trim()) && new RegExp(`(?<![\\p{L}\\p{N}])${escaped(name)}(?![\\p{L}\\p{N}])`, "iu").test(readForName(text, name, cast));

/** Whether these words name this person of the cast. */
export const namesPerson = names;

/** Words that put several people in frame without naming them: then the names in the opening are not the whole list. */
const TOGETHER = /\b(?:both|all (?:of them|two|three|four|five|six)|the (?:two|three|four|five|six|pair|trio|team|group|crew|gang|others|rest)|everyone|everybody|together)\b/i;

/**
 * The people in a shot's first frame, out of `cast` (the people the shot lists). The planner's own list when it gave one:
 * an empty list says nobody is in frame yet. Else the names the opening line writes. Null when neither says, and then
 * everyone the shot lists is taken to be in frame from the start, as before.
 */
export function openingCast(shot: { openState?: string; openPeople?: readonly string[] }, cast: readonly string[]): string[] | null {
  const opening = shot.openState?.trim() ?? "";
  // Someone the opening line itself names is in it, whatever the list left out.
  if (shot.openPeople) return cast.filter((name) => shot.openPeople!.some((row) => samePerson(row, name)) || names(opening, name, cast));
  if (!opening || TOGETHER.test(opening)) return null;
  const named = cast.filter((name) => names(opening, name, cast));
  return named.length ? named : null;
}

const SPOT: ReadonlyArray<[RegExp, string]> = [
  [/\bframe[- ]?left\b|\b(?:far |on the |at the |to the )?left(?: edge| side| of (?:the )?frame)?\b/i, "left"],
  [/\bframe[- ]?right\b|\b(?:far |on the |at the |to the )?right(?: edge| side| of (?:the )?frame)?\b/i, "right"],
  // "Just left of centre" is on the left.
  [/(?<!\b(?:left|right) of (?:the )?)\b(?:frame[- ]?)?cent(?:re|er)(?: frame)?\b|\bin the middle\b/i, "centre"],
  [/\bforeground\b/i, "foreground"],
  [/\bbackground\b/i, "background"],
];
/**
 * Where a clause puts each of the people it names. "Grim center and Marella right" gives each the place written after their
 * name; "Grim and Marella wait frame-left" gives both the one place there is; a clause that opens on the place ("frame-left,
 * Grim") gives it to whoever follows. Read as one place for the whole clause, two people standing apart were taken to share it.
 */
function spotsOf(clause: string, cast: readonly string[]): Array<{ name: string; spot: string }> {
  const spots = SPOT.flatMap(([re, spot]) => [...clause.matchAll(new RegExp(re.source, "gi"))].map((hit) => ({ at: hit.index, spot }))).sort((a, b) => a.at - b.at);
  const people = cast.filter((name) => names(clause, name, cast)).map((name) => ({ name, at: clause.toLowerCase().indexOf(name.trim().toLowerCase()) })).sort((a, b) => a.at - b.at);
  if (!spots.length || !people.length) return [];
  const placeFirst = spots[0]!.at < people[0]!.at;
  return people.map(({ name, at }) => ({ name, spot: (placeFirst ? spots.filter((row) => row.at < at).at(-1) : spots.find((row) => row.at > at) ?? spots.at(-1))!.spot }));
}

/** Words that already say how two people stand to each other. */
const RELATED = /\b(?:beside|behind|next to|in front of|side by side|near(?:er|est)|near us|clos(?:er|est)|far(?:ther|thest)?(?= (?:back|off|away|behind|beyond|from)\b)|farther|further|furthest|beyond|apart|between|facing|opposite|ahead of|above|below|flank(?:s|ed|ing)?|shoulder to shoulder|back to back|each other|one another|together|arm in arm|hand in hand|holding hands)\b/i;

/**
 * People an opening puts on the same spot of the frame with nothing said about how they stand to each other, as groups
 * of names. A clause that relates them ("Marella behind Volt") is left alone.
 */
export function sharedSpots(opening: string, cast: readonly string[]): string[][] {
  const at = new Map<string, string[]>();
  const clauses = opening.split(/[,;.]\s+|\s+while\s+/);
  // A clause elsewhere that relates the same people ("Grim and Marella side by side") has already said how they stand.
  const related = (group: readonly string[]) => clauses.some((clause) => RELATED.test(clause) && group.every((name) => names(clause, name, cast)));
  for (const [i, clause] of clauses.entries()) {
    // "Grim frame-left, farther off": what stands after a comma may be said of whoever stands before it.
    const after = clauses[i + 1] ?? "";
    if (RELATED.test(clause) || (RELATED.test(after) && !cast.some((name) => names(after, name, cast)))) continue;
    // In the order the opening writes them, so the line added reads as the opening does.
    for (const { name, spot } of spotsOf(clause, cast)) if (!(at.get(spot) ?? []).includes(name)) at.set(spot, [...(at.get(spot) ?? []), name]);
  }
  return [...at.values()].filter((group) => group.length > 1 && !related(group));
}

const listed = (group: readonly string[]) => (group.length > 1 ? `${group.slice(0, -1).join(", ")} and ${group.at(-1)}` : group[0] ?? "");

/** How a group that was put on one spot stands: one behind the other, and never in a row. */
const oneBehindTheOther = ([first, ...rest]: readonly string[]) => `${first} ${rest.length > 1 ? "nearest" : "nearer"} to us and ${listed(rest)} further back, with clear space between them`;

/**
 * The opening with each such group told apart, and the planner's own words kept: one nearer to us than the next in a kind of film
 * whose people are never set out for us (`GenreCraft.firstFrame.inDepth`), and side by side in any other.
 */
export function withSpotsApart(opening: string, cast: readonly string[], inDepth = false): string {
  const groups = sharedSpots(opening, cast);
  if (!groups.length) return opening;
  const told = groups.map((group) => (inDepth ? oneBehindTheOther(group) : `${listed(group)} side by side with clear space between them`)).join(", ");
  return `${opening.trim().replace(/[.\s]+$/, "")}, ${told}`;
}

/**
 * Whether the pictures a clip starts and ends on show everyone the shot lists: nobody comes in after the first frame, or an
 * end picture shows them once they have. A model that takes no pictures of people can then be sent the frames alone.
 */
export function framesShowCast(subjects: ReadonlyArray<{ enters?: boolean }> | undefined, endPicture: boolean): boolean {
  return endPicture || !(subjects ?? []).some((row) => row.enters);
}

const COUNT = ["no one", "one person", "two people", "three people", "four people"];

/** Said in a start picture of a shot whose people all come into frame after it. */
export const NOBODY_YET_LINE = "Nobody is in this picture: the people of this shot come into frame after it.";

/** The cast line of a start picture: the people in its first frame only, or that nobody is in it yet. */
export function openingCastLine(inFrame: readonly string[]): string {
  if (!inFrame.length) return NOBODY_YET_LINE;
  return `People in frame are limited to ${listed(inFrame)} (at most ${COUNT[inFrame.length] ?? `${inFrame.length} people`}).`;
}

/** Words that put a person in a picture without naming one. */
const FIGURE = /\b(?:figures?|silhouettes?|people|person|persons|crew|team|trio|pair|someone|somebody|anyone|men|women|man|woman|soldiers?|guards?men|thieves|thief|passengers?|riders?|shapes? of (?:a |the )?(?:man|woman|person|people))\b/i;

/**
 * An opening whose first frame holds nobody, with every clause that shows a person taken out. The planner listed nobody
 * for the first frame and still wrote "three small figures visible at its open bay": the picture was then told both, drew
 * three strangers at the bay, and the clip brought the real three in beside them. The planner's other words stay; an
 * opening that would be left with nothing is returned as it was.
 */
export function withoutFigures(opening: string): string {
  const kept = opening.split(/(?<=[.!?])\s+/).map((sentence) => {
    const end = /[.!?]$/.exec(sentence)?.[0] ?? "";
    const clauses = sentence.replace(/[.!?]$/, "").split(/,\s+|;\s+|\s+(?:with|while|as)\s+(?=[^,;]*\b(?:figures?|silhouettes?|people|crew)\b)/);
    const left = clauses.filter((clause) => !FIGURE.test(clause));
    return left.length ? `${left.join(", ")}${end}` : "";
  }).filter(Boolean).join(" ").trim();
  return kept || opening;
}

const OPENING = /(\bOpens with:\s)([^\n]*?)(?=\s(?:Lens|Motion|Blocking|Ends with|Setting|Scene|Props|Colours|Scene lighting|Scene camera|Mood|Lighting):\s|\n|$)/;

/**
 * A shot's words with its "Opens with:" line cleaned of figures (`withoutFigures`), for a shot whose people all come into
 * frame. The cleaning is done when a plan is made; this does the same for a plan made before it, each time its picture or
 * its clip is made, so an old plan does not keep three strangers in its first frame.
 */
export function withEmptyOpening(prompt: string): string {
  return prompt.replace(OPENING, (_all, label: string, opening: string) => { const end = /[.\s]*$/.exec(opening)?.[0] ?? ""; return `${label}${withoutFigures(opening.slice(0, opening.length - end.length)).replace(/[.\s]+$/, "")}${end}`; });
}
