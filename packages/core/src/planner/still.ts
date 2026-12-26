/** Said on every shot picture that a clip starts from: it is the first frame, so the action is about to happen, not over. */
export const FIRST_MOMENT = "The first moment of the shot, as its action begins.";

/**
 * Labelled parts of a shot's words that describe change over time, up to the next label or the end of the line. The scene
 * lines that follow a shot's words (Scene, Props, Colours, light, Mood) are labels too: without them here, "Ends with: ..."
 * ran to the end of the line and took the place, its props and its light out of every picture.
 */
const LABELS = "Lens|Opens with|Motion|Blocking|Ends with|Setting|Scene|Props|Colours|Scene lighting|Scene camera|Mood|Lighting";
const OVER_TIME = new RegExp(String.raw`\s*\b(?:Motion|Ends with):\s[^\n]*?(?=\s(?:${LABELS}):\s|\n|$)`, "g");
const MOVES = new RegExp(String.raw`\s*\bBlocking:\s[^\n]*?(?=\s(?:${LABELS}):\s|\n|$)`, "g");
const OPENS = new RegExp(String.raw`\s*\bOpens with:\s([^\n]*?)(?=\s(?:${LABELS}):\s|\n|$)`);
const FIRST_LABEL = new RegExp(String.raw`\s(?:${LABELS}):\s`);

/**
 * A shot's words for the picture its clip starts from. The words say what happens over the whole shot ("Motion: ...",
 * "Ends with: ...") and a picture is one moment: given the whole arc, a picture model drew the ending or a blur of start and
 * end. Those parts go, where everyone stands stays, and the picture is told it is the first moment.
 *
 * When the shot says how it opens ("Opens with: ..."), that takes the place of the shot's own description: the
 * description lists everything that happens, and a picture model given it drew every action at once, even told to draw
 * the first moment. The lines after it (lens, setting, cast) stay. A script's own words run over several lines, with the
 * opening at the end of the last: read from the first line alone, the whole scene went to the picture beside its first moment.
 *
 * With an opening, "Blocking: ..." goes too: the opening already says who is where, and the planner writes blocking as the
 * moves of the whole shot. Given both, a picture model drew the opening and the moves together: a person standing where the
 * opening put her and running where the blocking sent her, two of her in one picture. A shot with no opening keeps its
 * blocking, which is then the only line that says where anyone is.
 */
export function stillWords(text: string): string {
  const lines = text.replace(/[^\S\n]{2,}/g, " ").split("\n"), opening = lines.findIndex((row) => OPENS.test(row));
  const [first = "", ...rest] = lines.slice(Math.max(0, opening));
  const opens = OPENS.exec(first)?.[1]?.trim().replace(/[.\s]+$/, "");
  let line = first.replace(OPENS, "");
  if (opens) { const at = line.search(FIRST_LABEL); line = `${opens}.${at >= 0 ? line.slice(at) : ""}`; }
  const timeless = [line, ...rest].join("\n").replace(OVER_TIME, "");
  const kept = (opens ? timeless.replace(MOVES, "") : timeless).replace(/[ \t]{2,}/g, " ").replace(/(?<!\s)\s+([.,;])/g, "$1").trim();
  return kept.includes(FIRST_MOMENT) ? kept : `${kept} ${FIRST_MOMENT}`.trim();
}
