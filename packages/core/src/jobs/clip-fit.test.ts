import { describe, expect, it } from "vitest";
import { isRiffError } from "../errors.js";
import { additionRank } from "../harness/compile.js";
import { hideCastNames } from "../planner/names.js";
import { withReferenceLegend } from "../provider/face.js";
import { clipDroppable, directionLine } from "./clip-fit.js";
import { assertVideoPayload, buildVideoInput } from "./video.js";

/**
 * A recorded draft clip of shot 1, as its job saved it: refused before it was sent with
 * "The prompt is too long for Camera and Style." on a model that takes 2,500 characters. The prompt Riff had compiled is
 * 2,297; what follows it at send (each of three names swapped for its picture's label, twenty times, and the picture
 * legend) took it over, and nothing was listed that could be dropped.
 */
const PROMPT = "Establishing wide shot that sets the location. Storm sea, night. A sky-fortress hangs over black waves, searchlights sweeping. Three figures drop onto its hull from an airship: Volt lands first and cracks the plating, Grim rolls out of the landing, Marella lands lightly, crests flaring. MARELLA: \"Ninety seconds before the tide turns. Don't be late.\" Opens with: Wide shot of the sky-fortress hanging over black storm waves at night, searchlight beams sweeping, the airship visible above, no figures on the hull yet. Motion: First, The sky-fortress hangs over storming black sea, searchlights sweeping through rain. Then, Volt drops from the airship and lands hard on the hull, cracking the plating. Then, Grim rolls out of the landing beside Volt. Finally, Marella lands lightly frame-right, crests flaring, and delivers her line. Blocking: Three figures drop from airship above onto fortress hull in sequence: Volt left, Grim centre, Marella right. Ends with: The three stand on the cracked hull plating, Marella frame-right with crests lit, searchlights behind them.\nPeople in frame are limited to Marella, Grim and Volt (at most three people). Mood: ominous. Lighting: hard. Keep every person exactly as in the first frame: the same face, hair, outfit and colours from start to end. Hand-drawn 2D cel animation on flat artwork: characters move in held drawings, snapping between clear key poses, with smear frames on fast moves; flat colour and line stay the same from frame to frame. No smooth 3D in-between motion, no parallax, depth blur or volumetric light. The camera only holds, pans, tilts or pushes in on the artwork. Marella: Atlantean fishwoman: teal scaled skin, fin-crests at the forearms and a flowing dorsal crest, gills at the neck. Confident and glamorous. Marella wears A sleek form-fitting teal-and-silver armour suit. Grim: Anthropomorphic dog-man: lean, grey fur, a torn left ear. Grim wears A long dark coat, flight goggles, a plasma blade on the forearm. Volt: Towering matte-black combat robot: one amber visor slit, a shoulder cannon, scuffed plating. Volt wears Scuffed matte-black armour plating. Airship: Sleek black transport craft with swept-back fins, smaller than the fortress, running lights along its belly. slow push in. clean ink lines, flat color, cel look";
const TYPED = "Establishing wide shot that sets the location. Storm sea, night. A sky-fortress hangs over black waves, searchlights sweeping. Three figures drop onto its hull from an airship: Volt lands first and cracks the plating, Grim rolls out of the landing, Marella lands lightly, crests flaring. MARELLA: \"Ninety seconds before the tide turns. Don't be late.\" Opens with: Wide shot of the sky-fortress hanging over black storm waves at night, searchlight beams sweeping, the airship visible above, no figures on the hull yet. Motion: First, The sky-fortress hangs over storming black sea, searchlights sweeping through rain. Then, Volt drops from the airship and lands hard on the hull, cracking the plating. Then, Grim rolls out of the landing beside Volt. Finally, Marella lands lightly frame-right, crests flaring, and delivers her line. Blocking: Three figures drop from airship above onto fortress hull in sequence: Volt left, Grim centre, Marella right. Ends with: The three stand on the cracked hull plating, Marella frame-right with crests lit, searchlights behind them.\nPeople in frame are limited to Marella, Grim and Volt (at most three people). Mood: ominous. Lighting: hard. Keep every person exactly as in the first frame: the same face, hair, outfit and colours from start to end.";
const ADDED: readonly string[] = [
  "Hand-drawn 2D cel animation on flat artwork: characters move in held drawings, snapping between clear key poses, with smear frames on fast moves; flat colour and line stay the same from frame to frame. No smooth 3D in-between motion, no parallax, depth blur or volumetric light. The camera only holds, pans, tilts or pushes in on the artwork.",
  "Marella: Atlantean fishwoman: teal scaled skin, fin-crests at the forearms and a flowing dorsal crest, gills at the neck. Confident and glamorous.",
  "Marella wears A sleek form-fitting teal-and-silver armour suit.",
  "Grim: Anthropomorphic dog-man: lean, grey fur, a torn left ear.",
  "Grim wears A long dark coat, flight goggles, a plasma blade on the forearm.",
  "Volt: Towering matte-black combat robot: one amber visor slit, a shoulder cannon, scuffed plating.",
  "Volt wears Scuffed matte-black armour plating.",
  "Airship: Sleek black transport craft with swept-back fins, smaller than the fortress, running lights along its belly."
];
/** The ids the compiler gave those lines, in the same order. */
const IDS = ["style-motion", "cast-marella", "cast-marella-wears", "cast-grim", "cast-grim-wears", "cast-volt", "cast-volt-wears", "prop-airship"];

const CAP = 2500;
const HANDLES = new Map([["Marella", "<<<image_1>>>"], ["Grim", "<<<image_2>>>"], ["Volt", "<<<image_3>>>"]]);
const swap = (text: string) => hideCastNames(text, HANDLES);
const LEGEND = ["<<<image_1>>>", "<<<image_2>>>", "<<<image_3>>>"].map((label) => `${label}: only who this character is, keep face and features.`).join(" ");
/** The compiler's lines, most important first, as `freezeCompile` now saves them. */
const RANKED = ADDED.map((text, i) => ({ text, id: IDS[i]!, i })).sort((a, b) => additionRank(b) - additionRank(a) || a.i - b.i).map((row) => row.text);

describe("a clip is never refused for lines Riff added", () => {
  const sent = swap(PROMPT);

  it("the recorded prompt fits when compiled and is over once the names are swapped and the legend is added", () => {
    expect(PROMPT.length).toBe(2297);
    expect(PROMPT.startsWith(TYPED)).toBe(true);
    for (const line of ADDED) expect(PROMPT).toContain(line);
    expect(sent.length).toBeGreaterThan(PROMPT.length + 150);
    expect(`${sent}\n\n${LEGEND}`.length).toBeGreaterThan(CAP);
    // As it was sent: nothing may go, so it is refused.
    let refused: unknown;
    try { withReferenceLegend(sent, LEGEND, CAP); } catch (error) { refused = error; }
    expect(isRiffError(refused) && refused.message).toBe("The prompt is too long for Camera and Style.");
  });

  it("now the least important of Riff's lines go until it fits, and every word of the shot's own stays", () => {
    const fitted = withReferenceLegend(sent, LEGEND, CAP, clipDroppable(sent, RANKED.map(swap)));
    expect(fitted.length).toBeLessThanOrEqual(CAP);
    expect(fitted.endsWith(LEGEND)).toBe(true);
    // The scene as written, the opening, the ordered moves and the ending are all still there.
    for (const label of ["Opens with", "Motion", "Ends with"]) expect(fitted).toContain(directionLine(sent, label)!);
    expect(fitted).toContain(swap('MARELLA: "Ninety seconds before the tide turns. Don\'t be late."'));
    expect(fitted).toContain("People in frame are limited to");
    // What went: the blocking line (the ordered moves already say it), then the prop; the look of the three and how a drawn film moves stay.
    expect(fitted).not.toContain("Blocking:");
    expect(fitted).not.toContain("Airship: Sleek black transport craft");
    expect(fitted).toContain("Hand-drawn 2D cel animation on flat artwork");
    for (const line of ADDED.slice(1, 7)) expect(fitted).toContain(swap(line));
  });

  it("the room is the model's: a longer one keeps everything, a shorter one drops more, and only the shot's own words are ever refused", () => {
    const droppable = clipDroppable(sent, RANKED.map(swap));
    const roomy = withReferenceLegend(sent, LEGEND, 5000, droppable);
    expect(roomy).toBe(`${sent}\n\n${LEGEND}`);
    const tight = withReferenceLegend(sent, LEGEND, 1900, droppable);
    expect(tight.length).toBeLessThanOrEqual(1900);
    // The style's own motion is the last of Riff's lines to go.
    expect(tight).toContain("Hand-drawn 2D cel animation on flat artwork");
    for (const label of ["Opens with", "Motion", "Ends with"]) expect(tight).toContain(directionLine(sent, label)!);
    let refused: unknown;
    try { withReferenceLegend(sent, LEGEND, 1300, droppable); } catch (error) { refused = error; }
    expect(isRiffError(refused)).toBe(true);
  });

  it("the order is the compiler's own: rules first, then props and the rest, then who people are, and how the style moves last", () => {
    const order = ["style-motion", "cast-volt", "prop-airship", "rule-picture-0", "photoreal", "shot-setting"].sort((a, b) => additionRank({ id: a }) - additionRank({ id: b }));
    expect(order).toEqual(["rule-picture-0", "photoreal", "prop-airship", "shot-setting", "cast-volt", "style-motion"]);
    expect(RANKED[0]).toBe(ADDED[0]);
    expect(RANKED.at(-1)).toBe(ADDED.at(-1));
  });

  it("a blocking line stays when no ordered motion says the moves, and a prompt with no labels gives only Riff's lines", () => {
    expect(clipDroppable("A man walks. Blocking: he crosses left to right.", ["Look: warm."])).toEqual(["Look: warm."]);
    expect(clipDroppable("A man walks. Motion: First, he stands. Finally, he walks. Blocking: he crosses left to right. Ends with: he is gone.", ["Look: warm."])).toEqual(["Look: warm.", "Blocking: he crosses left to right."]);
  });

  it("the clip input is built with them: the job's own saved lines are used when none are passed", () => {
    const schema = { components: { schemas: { Input: { properties: { prompt: { type: "string" }, image_url: { type: "string" }, reference_image_urls: { type: "array", items: { type: "string" } } } } } } };
    const slots = [1, 2, 3].map((n) => ({ url: `https://files.example/${n}.png`, role: "identity" as const, strength: 1 }));
    const payload = assertVideoPayload({ prompt: sent, shotId: "sht_1", model: "some/reference-to-video", compile: { prompt: sent, notes: [], dropped: [], flags: [], profileId: "generic", profileVersion: 1, compileVersion: 1, asWritten: false, added: ADDED.map(swap), droppable: RANKED.map(swap) } });
    const input = buildVideoInput(schema, payload, { start: "https://files.example/start.png", slots, legend: LEGEND, promptCap: CAP }) as { prompt: string };
    expect(input.prompt.length).toBeLessThanOrEqual(CAP);
    expect(input.prompt.endsWith(LEGEND)).toBe(true);
    expect(input.prompt).toContain(directionLine(sent, "Motion")!);
  });
});

it("Riff's own lines make room for what the names grow by on the way to the model, and nothing is refused for it", () => {
  const words = "@Element1 runs at @Element2.", line = "Filmed by hand.", whole = `${words} ${line}`;
  expect(withReferenceLegend(whole, "", whole.length, [line])).toBe(whole);
  expect(withReferenceLegend(whole, "", whole.length, [line], 6)).toBe(words);
  expect(withReferenceLegend(words, "", words.length, [], 6)).toBe(words);
});
