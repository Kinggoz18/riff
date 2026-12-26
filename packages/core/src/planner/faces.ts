import type { ShotAngle } from "../harness/spec.js";
import type { GenreCraft } from "./genres.js";
import type { PlannedShot } from "./parse.js";
import { samePerson } from "./people.js";

/**
 * Whose face is seen, angle by angle. A video model holds a face that is near, alone and nearly still. One that is small, beside
 * another or thrown about comes out as somebody else's, and so does one that its first picture never showed. A film cut well
 * needs few of them: people are told apart by what they wear, carry and give off, and a face is kept for what changes in it.
 *
 * How much a kind of film leans on faces is its own (`GenreCraft.faces`). A plan of such a kind says of every angle whose face is
 * seen in it (`ShotAngle.faces`), and each later step reads that: the picture a clip starts from, what the clip is told, the free
 * checks of the plan and the check of the take. A plan that says nothing of it is made as it always was.
 */

/** Said in an angle where somebody is and no face is: told only where the camera stands, a video model turns people round to it. */
export const NO_FACE = "no face seen";

/** Told to whoever checks a take of a kind that is mostly told without faces. */
export const FACELESS_CHECK = "Much of it is filmed with nobody's face in it, on purpose: backs, hands, dark shapes and people far off are no fault, and there people are known by their hair, build, clothes and colours.";

/** Words for nobody, as a plan may write them. */
const NOBODY = /^(?:none|nobody|no[- ]?one|no faces?|n\/a|null|-)$/i;
/** Whose faces an angle shows, as a plan writes it: a list, or names in a line. Undefined where it says nothing. */
export function asFaces(raw: unknown): string[] | undefined {
  if (typeof raw !== "string" && !Array.isArray(raw)) return undefined;
  const rows = (Array.isArray(raw) ? raw : raw.replace(/\s+/g, " ").split(/ ?[,;&] ?| and /i)).flatMap((row) => (typeof row === "string" ? [row.replace(/\s+/g, " ").trim().slice(0, 80)] : []));
  return [...new Set(rows.filter((row) => row && !NOBODY.test(row)))].slice(0, 12);
}

type Seen = Pick<ShotAngle, "faces">;
/** Whether a plan says of any of these angles whose face is seen. */
export const saysFaces = (angles: readonly Seen[] | undefined): boolean => Boolean(angles?.some((angle) => angle.faces));

const joined = (a: readonly string[], b: readonly string[]) => [...a, ...b.filter((name) => !a.some((other) => samePerson(other, name)))];
/** Everybody whose face is seen in any of these angles, in the order they are seen. Null where the plan does not say. */
export const facesIn = (angles: readonly Seen[] | undefined): string[] | null => (saysFaces(angles) ? angles!.reduce<string[]>((all, angle) => joined(all, angle.faces ?? []), []) : null);

/** Two angles that become one show every face either did. */
export function facesOfBoth(a: Seen, b: Seen): Seen {
  return a.faces || b.faces ? { faces: joined(a.faces ?? [], b.faces ?? []) } : {};
}

/** The same angles with every face a later one shows in the first too: it is the one the clip's picture is drawn for. */
export function withFacesFirst<T extends Seen>(angles: readonly T[]): T[] {
  const first = angles[0], all = facesIn(angles);
  return !first || !all || all.length === (first.faces?.length ?? 0) ? [...angles] : [{ ...first, faces: joined(first.faces ?? [], all) }, ...angles.slice(1)];
}

const list = (names: readonly string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0] ?? "");

/**
 * Said on the picture a clip starts from: whose faces the model has to learn from it, or that it shows none. `people` is how many
 * are in it. Null where the plan does not say, or where nobody is there.
 */
export function facesPictured(angles: readonly Seen[] | undefined, people: number): string | null {
  const faces = facesIn(angles);
  if (!faces || !people) return null;
  if (!faces.length) return "No face can be made out in this picture: everybody in it is turned away, in shadow, cut off by the frame or too far off, as the words say.";
  return `The face${faces.length > 1 ? "s" : ""} of ${list(faces)} ${faces.length > 1 ? "are" : "is"} turned to us, in clear light and near enough to make out every feature.${people > faces.length ? " Nobody else's face has to be seen." : ""}`;
}

/** Told to whoever checks the take: where a face is meant to be seen, and what somebody is known by everywhere else. */
export function facesChecked(angles: readonly Seen[] | undefined): string | null {
  const all = facesIn(angles);
  if (!all) return null;
  const at = angles!.flatMap((angle, i) => (angle.faces?.length ? [`${list(angle.faces)} in ${i + 1}`] : []));
  return `faces: ${at.length ? `seen in these angles only (${at.join("; ")})` : "none is meant to be seen"}. Everywhere else people are turned away, hidden, cut off by the frame or far off on purpose: know them there by hair, build, clothes and colours, and never count a face that is not seen against identity or cast`;
}

type FacesOf = NonNullable<GenreCraft["faces"]>;
const percent = (part: number) => `${Math.round(part * 100)}%`;
const angleList = (at: readonly number[]) => `angle${at.length > 1 ? "s" : ""} ${list(at.map(String))}`;
/** What to do instead, wherever a face is one too many. */
const WITHOUT = "from behind, from above, by the hands or against the light";

/**
 * What a plan does with faces that its kind and its video model do not hold, for whoever reads it over. The first angle of a shot
 * that has several is left out of the count: it is the picture the clip starts from, so it shows every face the shot will.
 */
export function faceProblems(shots: ReadonlyArray<Pick<PlannedShot, "angles" | "cut" | "location">>, { most, each }: FacesOf): Array<{ shot: number; problem: string }> {
  const out: Array<{ shot: number; problem: string }> = [];
  const counted: Array<{ shot: number; angle: number; sec: number; face: boolean }> = [];
  shots.forEach((shot, i) => {
    const angles = shot.angles ?? [], all = facesIn(angles);
    if (!all) return;
    const opens = angles[0]!.faces ?? [], late = all.filter((name) => !opens.some((other) => samePerson(other, name)));
    angles.forEach((angle, k) => { if (k || angles.length === 1) counted.push({ shot: i + 1, angle: k + 1, sec: angle.sec, face: Boolean(angle.faces?.length) }); });
    if (late.length) out.push({ shot: i + 1, problem: `Shows the face of ${list(late)} later on, and its first frame does not: the video model knows only the faces in the picture it starts from. Turn that face to us in the first frame, or film it ${WITHOUT}.` });
    if (each && all.length > each) out.push({ shot: i + 1, problem: `Shows the faces of ${list(all)}: a shot like this holds ${each === 1 ? "one" : each}. Keep ${each === 1 ? "whose shot it is" : "those whose shot it is"}, and film the rest ${WITHOUT}.` });
    // The next clip's picture is drawn anew: the same face on both sides of that cut is two drawings of it, side by side.
    const before = shots[i - 1], left = before?.angles?.at(-1)?.faces ?? [], place = (row: typeof shot) => (row.location ?? "").trim().toLowerCase();
    const twice = before && shot.cut === "hard" && place(before) === place(shot) ? opens.filter((name) => left.some((other) => samePerson(other, name))) : [];
    if (twice.length) out.push({ shot: i, problem: `Ends on the face of ${list(twice)}, and shot ${i + 1} opens on it again from a picture drawn anew, so the two are held against each other. End on something with no face in it: what the last move sent off, a hand, a back, the place.` });
  });
  const total = counted.reduce((sum, row) => sum + row.sec, 0), seen = counted.filter((row) => row.face), shown = seen.reduce((sum, row) => sum + row.sec, 0);
  if (total > 0 && shown / total > most + 1e-6) {
    // The longest go first, and no more of them than bring it under.
    let over = shown - most * total;
    const go: typeof seen = [];
    for (const row of [...seen].sort((a, b) => b.sec - a.sec)) { if (over <= 1e-6) break; go.push(row); over -= row.sec; }
    const where = [...new Set(go.map((row) => row.shot))].sort((a, b) => a - b).map((shot) => `shot ${shot}, ${angleList(go.filter((row) => row.shot === shot).map((row) => row.angle).sort((a, b) => a - b))}`);
    out.push({ shot: 0, problem: `After the first angles somebody's face is seen for ${percent(shown / total)} of the time, and a film of this kind holds together at ${percent(most)} or less. Film some of these without one, ${WITHOUT}: ${where.join("; ")}.` });
  }
  return out;
}
