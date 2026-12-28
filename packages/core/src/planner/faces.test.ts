import { describe, expect, it } from "vitest";
import { criticChecklist, fieldEdit } from "../harness/critique.js";
import { parseAngles, type ShotAngle } from "../harness/spec.js";
import { anglesAsWritten, angleWords, fewerAngles, inOneView, openingOf } from "./angles.js";
import { craftFor, shotCraft } from "./craft.js";
import { directionLints, directShots } from "./direct.js";
import { asFaces, FACELESS_CHECK, faceProblems, facesChecked, facesIn, facesPictured, NO_FACE, withFacesFirst, withFacesLearned } from "./faces.js";
import { genreLine, GENRES, READ_GENRES, type GenreCraft } from "./genres.js";
import type { PlannedShot } from "./parse.js";
import { parsePlan } from "./parse.js";
import { applyPlanEdits, parseReview, reviewPrompt } from "./passes.js";
import { namedOnce, peopleOf } from "./people.js";
import { LOOK_LOCK_FACELESS_LINE, LOOK_LOCK_LINE, pictureRuleLines } from "./picture-rules.js";
import { openedAnew, shotInParts } from "./part-shot.js";
import { planFieldRoom } from "./room.js";
import { FILM_CRAFT } from "./story-crafts.js";
import { storyboardSystem, type StoryboardAsk } from "./storyboard.js";
import { PLAN_TEMPLATES } from "./templates.js";

const KLING = "kwaivgi/kling-v4.5-preview", OTHER = "acme/image-to-video";
const angle = (faces: string[] | undefined, over: Partial<ShotAngle> = {}): ShotAngle => ({ sec: 2, size: "medium", camera: "over her shoulder", action: "Her blade comes down on his", ...(faces ? { faces } : {}), ...over });
const shot = (angles: ShotAngle[], over: Partial<PlannedShot> = {}): PlannedShot => ({ prompt: "They fight.", durationSec: 10, cameraPreset: null, mood: "", lighting: "", cut: "hard", references: [], cast: ["Mara", "Voss"], location: "Roof", angles, beats: angles.map((row) => row.action), ...over });
const ask = (over: Partial<StoryboardAsk>): StoryboardAsk => ({ source: "idea", genre: null, stylePackId: null, format: null, cameras: ["static"], fields: planFieldRoom(null), limits: { min: 3, max: 45, durations: [], modelId: KLING }, ...over });
const ALL: GenreCraft[] = [...PLAN_TEMPLATES, ...GENRES, ...READ_GENRES].flatMap((row) => (row.craft ? [row.craft] : [])).concat(FILM_CRAFT);

describe("whose face an angle shows", () => {
  it("is read however a plan writes it, and is not known where it says nothing", () => {
    expect(asFaces(["Mara", " Voss ", "Mara", 3, ""])).toEqual(["Mara", "Voss"]);
    expect(asFaces("Mara and Voss")).toEqual(["Mara", "Voss"]); expect(asFaces("Mara, Voss & Ines")).toEqual(["Mara", "Voss", "Ines"]);
    for (const none of ["", "none", "Nobody", "no one", "no face", "-", [], [""], ["none"]]) expect(asFaces(none), JSON.stringify(none)).toEqual([]);
    for (const unsaid of [undefined, null, 4, {}]) expect(asFaces(unsaid)).toBeUndefined();
    const [some, none, unsaid] = parseAngles([{ sec: 1, action: "a", faces: ["Mara"] }, { sec: 1, action: "b", face: "" }, { sec: 1, action: "c" }]);
    expect([some!.faces, none!.faces]).toEqual([["Mara"], []]); expect(unsaid).not.toHaveProperty("faces");
    expect(facesIn([some!, none!, unsaid!])).toEqual(["Mara"]); expect(facesIn([none!])).toEqual([]); expect(facesIn([unsaid!])).toBeNull(); expect(facesIn(undefined)).toBeNull();
  });
  it("is kept by one name, and where angles are joined", () => {
    const people = peopleOf([{ name: "Mara Voss", aliases: ["Mara Voss", "Mara"] } as never]);
    expect(namedOnce([shot([angle(["Mara"]), angle([]), angle(undefined)])], people)[0]!.angles!.map((row) => row.faces)).toEqual([[people.resolve("Mara") ?? "Mara"], [], undefined]);
    expect(fewerAngles([angle([]), angle(["Mara"], { sec: 1 })], 1)[0]!.faces).toEqual(["Mara"]);
    expect(inOneView(shot([angle(["Mara"]), angle([]), angle(["Voss"])])).angles![0]!.faces).toEqual(["Mara", "Voss"]);
    for (const row of [fewerAngles([angle(undefined), angle(undefined, { sec: 1 })], 1)[0]!, inOneView(shot([angle(undefined), angle(undefined)])).angles![0]!]) expect(row).not.toHaveProperty("faces");
  });
  it("is told to the clip only where somebody is there and no face is, and never where the plan does not say", () => {
    const said = (row: ShotAngle, cast = ["Mara", "Voss"]) => angleWords([row, angle(["Mara"])], [], "", null, { cast });
    expect(said(angle([]))).toContain(`over her shoulder, ${NO_FACE}: Her blade`);
    expect(said(angle([], { action: "Voss is torn off the roof" }))).toContain(NO_FACE);
    expect(said(angle([], { action: "The water tower tips and comes down", camera: "from the street" }))).not.toContain(NO_FACE);
    for (const row of [angle(["Mara"]), angle(undefined)]) expect(said(row)).not.toContain(NO_FACE);
  });
  it("stays with an angle a person leaves alone, and is open again where they take the words out", () => {
    const planned = [angle(["Mara"], { action: "Mara runs at him" }), angle([])], words = `Motion: ${angleWords(planned, [], "", null, { cast: ["Mara", "Voss"] })}`;
    expect(anglesAsWritten(words, planned).map((row) => row.faces)).toEqual([["Mara"], []]);
    expect(anglesAsWritten(words.replace(`, ${NO_FACE}`, ""), planned)[1]).not.toHaveProperty("faces");
    expect(anglesAsWritten(words.replace("Her blade comes down on his", "He ducks under her blade"), planned)[1]!.faces).toEqual([]);
  });
});

describe("the picture a clip starts from", () => {
  it("shows the faces the clip will, near enough to copy, or none at all", () => {
    expect(facesPictured([angle(["Mara"]), angle([]), angle(["Mara"])], 2)).toBe("The face of Mara is seen three quarters or side-on, near enough to know again, not looking at us. Nobody else's face has to be seen.");
    expect(facesPictured([angle(["Mara"]), angle(["Voss"])], 2)).toBe("The faces of Mara and Voss are seen three quarters or side-on, near enough to know again, not looking at us.");
    expect(facesPictured([angle([]), angle([])], 2)).toMatch(/^No face can be made out in this picture/);
    for (const [angles, people] of [[[angle(undefined)], 2], [[angle([])], 0], [undefined, 1]] as const) expect(facesPictured(angles, people)).toBeNull();
    const facts = { words: "Mara runs at Voss.", full: 2, backs: [], object: false, identity: true };
    expect(pictureRuleLines({ ...facts, faces: { line: "No face can be made out", none: true } })).toEqual(expect.arrayContaining(["No face can be made out", LOOK_LOCK_FACELESS_LINE]));
    expect(pictureRuleLines({ ...facts, faces: { line: "No face can be made out", none: true } })).not.toContain(LOOK_LOCK_LINE);
    expect(pictureRuleLines({ ...facts, faces: { line: "The face of Mara", none: false } })).toContain(LOOK_LOCK_LINE);
    // A hand is a part of somebody: nobody is counted by it.
    expect(pictureRuleLines({ ...facts, full: 1, uncounted: true }).join(" ")).not.toContain("Exactly one person");
  });
  it("is nearer where bodies are thrown about and a face has to be learned from it", () => {
    const words = "They fight. Opens with: Mara near us.";
    expect(openingOf(words, angle(["Mara"], { size: "wide" }), { wide: true, people: true, near: true })).toContain("Medium wide shot.");
    for (const first of [angle([], { size: "wide" }), angle(undefined, { size: "wide" })]) expect(openingOf(words, first, { wide: true, people: true, near: true })).toContain("Opens with: Wide shot.");
    // It is told one size, not the plan's as well.
    expect(openingOf("They fight. Opens with: Wide on the wrecked avenue. Mara is near us.", angle(["Mara"], { size: "wide" }), { wide: true, people: true, near: true })).toBe("Opens with: Medium wide shot. The wrecked avenue. Mara is near us.");
    expect(openingOf("They fight. Opens with: Wide on the wrecked avenue.", angle([], { size: "wide" }), { wide: true, people: true, near: true })).toBe("Opens with: Wide shot. Wide on the wrecked avenue.");
    // The whole of a gag stays wide, whoever is in it.
    expect(openingOf(words, angle(["Mara"], { size: "wide" }), { wide: true, people: true })).toContain("Opens with: Wide shot.");
  });
  it("is given every face a later angle shows, for free", () => {
    expect(withFacesFirst([angle([]), angle(["Voss"])]).map((row) => row.faces)).toEqual([["Voss"], ["Voss"]]);
    expect(withFacesFirst([angle(undefined), angle(undefined)])).toEqual([angle(undefined), angle(undefined)]);
    const ctx = { brief: "x", genre: "action", stylePackId: null, craft: craftFor({ genre: "action", modelId: KLING }), people: [{ name: "Mara" }, { name: "Voss" }] };
    const fixed = directShots([shot([angle(["Mara"]), angle([]), angle(["Voss"])])], ctx);
    expect(fixed.shots[0]!.angles![0]!.faces).toEqual(["Mara", "Voss"]); expect(fixed.fixes.map((row) => row.kind)).toContain("face");
    const left = directShots([shot([angle(["Mara"]), angle([])]), shot([angle(undefined), angle(undefined)])], ctx);
    expect(left.fixes.map((row) => row.kind)).not.toContain("face"); expect(left.shots[1]!.angles![0]).not.toHaveProperty("faces");
  });
});

describe("words somebody changed by hand", () => {
  const CAST = ["Mara", "Voss"], DIALOGUE = [{ who: "Voss", line: "Up here." }];
  const PLAN = [angle(["Mara"], { sec: 2, size: "medium-close", camera: "low, coming at us", action: "Mara sprints at Voss across the roof" }), angle([], { sec: 3, size: "wide", camera: "from above", action: "Mara's boot drives Voss through the roof of it" }), angle([], { sec: 2, size: "extreme-close", action: "his hand slides off the ledge", says: ["Up here."] })];
  const words = `They fight. Opens with: Mara near us. Motion: ${angleWords(PLAN, DIALOGUE, "", null, { cast: CAST })}`;
  const now = (text: string, plan = PLAN) => anglesAsWritten(text, plan, DIALOGUE, CAST);
  it("are read whole where nothing was changed", () => {
    expect(now(words)).toEqual(PLAN); expect(words.match(/no face seen/g)).toHaveLength(2);
  });
  it("keep whose face it is, how near it is and where the camera is, where one of them was changed", () => {
    const [first] = now(words.replace("sprints", "runs"));
    expect(first).toMatchObject({ faces: ["Mara"], size: "medium-close", camera: "low, coming at us", action: expect.stringContaining("runs at Voss") });
    expect(facesPictured(now(words.replace("sprints", "runs")), 2)).toMatch(/^The face of Mara is seen three quarters or side-on/);
    // Another person takes the place, another size, another camera: what it says now is what it is.
    const other = now(words.replace(/From the first frame into a medium close-up, low, coming at us: Mara sprints at Voss across the roof/, "Close-up, from the side: Voss laughs"))[0]!;
    expect(other).toMatchObject({ size: "close", action: "Close-up, from the side: Voss laughs" }); expect(other).not.toHaveProperty("faces"); expect(other).not.toHaveProperty("camera");
  });
  it("show the face of whoever they name, with the words that hid it taken out", () => {
    const one = now(words.replace(", no face seen: Mara's boot", ": Mara's boot"));
    expect(one.map((row) => row.faces)).toEqual([["Mara"], ["Mara", "Voss"], []]);
    // Every one of them hidden, and one shown again: it is learned from the picture, which is not told that there is none.
    const hidden = PLAN.map((row) => ({ ...row, faces: [] })), all = `Motion: ${angleWords(hidden, DIALOGUE, "", null, { cast: CAST })}`;
    expect(facesPictured(now(all, hidden), 2)).toMatch(/^No face can be made out/);
    expect(facesPictured(now(all.replace(", no face seen: Mara's boot", ": Mara's boot"), hidden), 2)).toMatch(/^The faces of Mara and Voss are seen three quarters or side-on.*not looking at us\.$/);
    // One that names nobody is open, and then nothing is said of faces that is not known.
    const open = now(all.replace(/, no face seen: M/g, ": M").replace("Mara's boot drives Voss", "a boot drives him").replace("Mara sprints at Voss", "she sprints"), hidden);
    expect(facesIn(open)).toBeNull(); expect(facesPictured(open, 2)).toBeNull(); expect(facesChecked(open)).toBeNull();
  });
  it("are open where the whole of them was written over, in a shot of one view as well", () => {
    for (const plan of [PLAN, [angle([], { action: "Mara runs from us" })]]) expect(facesPictured(now("Close on Mara's face in the rain. She starts to cry.", plan), 2) ?? "").not.toMatch(/^No face/);
    const one = [angle([], { size: "wide", action: "Mara runs from us" })], told = `Opens with: The roof. Motion: ${angleWords(one, [], "", null, { cast: CAST })}`;
    const near = [angle([], { size: "close", action: "Her boots skid on the ledge" })], alone = `Opens with: A ledge. Motion: ${angleWords(near, [], "", null, { cast: CAST })}\nPeople in frame are limited to Mara and Voss (at most two people).`;
    // Riff's own line about who is in the frame names them all: only the angle's own words say whose face is back.
    expect(facesIn(now(alone, near))).toEqual([]); expect(facesIn(now(alone.replace(", no face seen", ""), near))).toBeNull();
    expect(facesIn(now(told, one))).toEqual([]); expect(facesIn(now(told.replace(", no face seen", ""), one))).toEqual(["Mara"]);
  });
  it("are said to hide a face where somebody is, and nowhere else", () => {
    const told = (action: string, cast = ["Mara", "Conductor", "Storm"]) => angleWords([angle(["Mara"]), angle([], { action, camera: "level with the table" })], [], "", null, { cast }).includes("no face seen");
    for (const action of ["The conductor walks away down the aisle", "Soldiers run past", "Paul's back fills the door", "Her heel slides off the step", "A hand closes on the clasp", "Mara goes over the wall"]) expect(told(action), action).toBe(true);
    for (const action of ["The door swings back", "The minute hand jumps", "Rain runs down the black window", "The storm rolls in over the roofs", "A bus goes past the back door"]) expect(told(action), action).toBe(false);
  });
  it("say it with a capital where nothing stands before it", () => {
    const bare = { size: undefined, camera: undefined }, plan = [angle(["Mara"], { ...bare, action: "Mara turns" }), angle([], { ...bare, action: "Voss falls" })], told = `Motion: ${angleWords(plan, [], "", null, { cast: CAST })}`;
    expect(told).toContain("No face seen: Voss falls"); expect(now(told, plan).map((row) => row.faces)).toEqual([["Mara"], []]);
  });
});

describe("a first frame its clip learns faces from", () => {
  it("has whoever's face it has to show seen from the side, never turned to us, and leaves everybody else as they are", () => {
    const learned = (openState: string, faces: string[], cast = ["Ines", "Paul"]) => withFacesLearned({ openState, cast, angles: [angle([]), angle(faces)] }).openState;
    expect(learned("Ines at the window, face to us; Paul at the table, seen from behind, a cup in his hand.", ["Ines", "Paul"])).toBe("Ines at the window, face to us; Paul at the table, seen from the side, a cup in his hand.");
    expect(learned("Ines at the window. Paul at the table with his back to us.", ["Ines"])).toBe("Ines at the window. Paul at the table with his back to us.");
    expect(learned("Paul comes out from behind the bar, facing away from the camera, wet through.", ["Paul"])).toBe("Paul comes out from behind the bar, seen from the side, wet through.");
    expect(learned("A figure in silhouette against the door.", ["Paul"], ["Paul"])).toBe("A figure seen from the side against the door.");
    // Whose back it is, is whoever is named before it; what somebody does from behind, and what they turn away from, stays.
    expect(learned("Mara near us with her back to us, Voss beyond her.", ["Voss"], ["Mara", "Voss"])).toBe("Mara near us with her back to us, Voss beyond her.");
    expect(learned("Voss on his back on the car, seen from behind, Mara above him.", ["Voss"], ["Mara", "Voss"])).toBe("Voss on his back on the car, seen from the side, Mara above him.");
    for (const starts of ["Seen from behind, Ines waits by the door.", "From behind, Ines waits by the door.", "Her back to us, Ines waits by the door."]) expect(learned(starts, ["Ines"])).toBe("Seen from the side, Ines waits by the door.");
    expect(learned("Paul sits with his face hidden behind his hands.", ["Paul"])).toBe("Paul sits seen from the side.");
    expect(learned("It rains. From behind, Ines waits, her back to us, facing away.", ["Ines"])).toBe("It rains. Seen from the side, Ines waits, seen from the side.");
    for (const kept of ["Ines, turned away from the window, holds a cup.", "Paul grabs Ines from behind.", "Ines steps out from behind Paul."]) expect(learned(kept, ["Ines", "Paul"])).toBe(kept);
    expect(learned("Ines is seen from behind and Paul from the side.", ["Ines", "Paul"])).toBe("Ines is seen from the side and Paul from the side.");
    expect(learned("Ines has her back to us, and Paul reads.", ["Ines"])).toBe("Ines is seen from the side, and Paul reads."); expect(learned("Paul turns his back to the camera and lifts the lid.", ["Paul"])).toBe("Paul is seen from the side and lifts the lid.");
    expect(learned("Ines and Paul sit with their backs to us on the wall.", ["Ines", "Paul"])).toBe("Ines and Paul sit seen from the side on the wall.");
    for (const where of ["Wide, from behind Ines: Paul runs at us.", "From behind Paul we see the door."]) expect(learned(where, ["Ines", "Paul"])).toBe(where);
    const fine = { openState: "Paul faces us.", cast: ["Paul"], angles: [angle(["Paul"]), angle([])] }; expect(withFacesLearned(fine)).toBe(fine);
  });
  it("is the first of every shot a long one is parted into", () => {
    const angles = [angle(["Ines"], { sec: 8, size: "medium", action: "Ines shuts the door" }), angle([], { sec: 8, size: "close", action: "his hand closes on the cup" }), angle([], { sec: 8, size: "medium", camera: "at his waist", action: "Paul stands up" }), angle(["Paul"], { sec: 8, size: "close", action: "Paul looks at the door" })];
    const parts = shotInParts({ prompt: `They wait. Opens with: Ines at the door. Motion: ${angleWords(angles, [], "", null, { cast: ["Ines", "Paul"] })}\nPeople in frame are limited to Ines and Paul, each the same person in every angle.`, durationSec: 32, angles }, { min: 3, max: 16, durations: [] })!;
    expect(parts.map((part) => part.angles.map((row) => row.faces))).toEqual([[["Ines"], []], [["Paul"], ["Paul"]]]);
    expect(parts[1]!.prompt).toContain("Medium shot, at his waist: Paul stands up"); expect(parts[0]!.prompt).toContain("Close-up, over her shoulder, no face seen: his hand closes on the cup");
  });
  it("is told again where a shot that carried on starts on a picture of its own", () => {
    const angles = [angle([], { size: "medium", camera: "at her shoulder", action: "Mara stands at the rail" }), angle(["Mara"], { size: "close", camera: "coming round", action: "Mara turns" })];
    const prompt = `The roof. Opens with: Mara at the rail with her back to us, rain falling. Motion: ${angleWords(angles, [], "", null, { cast: ["Mara", "Voss"] })}\nPeople in frame are limited to Mara and Voss, each the same person in every angle.`;
    expect(prompt).toContain("Medium shot, at her shoulder, no face seen: Mara stands at the rail");
    const anew = openedAnew({ prompt, angles }, ["Mara", "Voss"])!;
    expect(anew.prompt).toContain("Opens with: Mara at the rail seen from the side, rain falling. Motion: [0-2s] Medium shot, at her shoulder: Mara stands at the rail."); expect(anew.prompt).toContain("\nPeople in frame are limited to Mara and Voss");
    expect(anew.angles.map((row) => row.faces)).toEqual([["Mara"], ["Mara"]]);
    // Nothing to tell: it shows them already, or shows nobody, or its plan does not say.
    expect(openedAnew({ prompt: anew.prompt, angles: anew.angles }, ["Mara", "Voss"])).toBeNull();
    const hidden = angles.map((row) => ({ ...row, faces: [] })), silent = angles.map(({ faces: _was, ...row }) => row), told = (rows: ShotAngle[]) => `The roof. Opens with: Mara at the rail with her back to us. Motion: ${angleWords(rows, [], "", null, { cast: ["Mara", "Voss"] })}`;
    for (const rows of [hidden, silent]) expect(openedAnew({ prompt: told(rows), angles: rows }, ["Mara", "Voss"])).toBeNull();
  });
  it("is the last one of the shot before, for a shot that carries on", () => {
    const FIGHT = { most: 1, each: 1 }, pair = (last: string[]) => [shot([angle(["Mara"], { sec: 1 }), angle(last, { sec: 9 })]), shot([angle([], { sec: 3 }), angle(["Mara"], { sec: 1 })], { cut: "continue" })];
    expect(faceProblems(pair(["Mara"]), FIGHT)).toEqual([]);
    expect(faceProblems(pair([]), FIGHT)).toEqual([{ shot: 2, problem: expect.stringMatching(/first frame, which is the last one of the shot before, does not: .* Film it from behind, .*, or start this shot on a cut, with that face seen from the side/) }]);
    const ctx = { brief: "x", genre: "action", stylePackId: null, craft: craftFor({ genre: "action", modelId: KLING }), people: [{ name: "Mara" }] }, fixed = directShots(pair([]), ctx);
    expect(fixed.shots[1]!.angles![0]!.faces).toEqual([]); expect(fixed.fixes.filter((row) => row.kind === "face")).toEqual([]);
  });
});

describe("what a plan is told of the faces in it", () => {
  const FIGHT = { most: 0.3, each: 1 };
  it("names a face the first frame does not show, and one too many in a shot", () => {
    const [late, many, ...rest] = faceProblems([shot([angle(["Mara"], { sec: 1 }), angle([], { sec: 6 }), angle(["Voss"], { sec: 1 })])], FIGHT);
    expect(late).toMatchObject({ shot: 1, problem: expect.stringMatching(/^Shows the face of Voss later on, and its first frame does not/) });
    expect(many).toMatchObject({ shot: 1, problem: expect.stringMatching(/^Shows the faces of Mara and Voss: a shot like this holds one/) });
    expect(rest).toEqual([]);
    expect(faceProblems([shot([angle(["Mara", "Voss"], { sec: 1 }), angle([], { sec: 6 })])], { most: 0.6 })).toEqual([]);
  });
  it("names the angles that bring a film over what its kind holds, the longest first, and leaves out the first of each shot", () => {
    const long = shot([angle(["Mara"], { sec: 9 }), angle(["Mara"], { sec: 1 }), angle(["Mara"], { sec: 4 }), angle([], { sec: 5 })]);
    expect(faceProblems([long], FIGHT)).toEqual([{ shot: 0, problem: expect.stringMatching(/for 50% of the time, .* at 30% or less\. .*: shot 1, angle 3\.$/) }]);
    expect(faceProblems([{ ...long, angles: long.angles!.map((row, i) => (i === 2 ? { ...row, faces: [] } : row)) }], FIGHT)).toEqual([]);
    // On a model that makes one view to a clip, every shot is a first angle: there they all count.
    const single = [shot([angle(["Mara"])]), shot([angle(["Mara"])], { location: "Street" }), shot([angle([])])];
    expect(faceProblems(single, FIGHT)).toEqual([{ shot: 0, problem: expect.stringMatching(/^Somebody's face is seen for 67% .*: shot 1, angle 1; shot 2, angle 1\.$/) }]);
  });
  it("names a cut that goes from a face to the same face, on two pictures drawn apart", () => {
    const pair = (cut: "hard" | "continue", location = "Roof", last: string[] = ["Mara"]) => [shot([angle(["Mara"], { sec: 1 }), angle([], { sec: 9 }), angle(last, { sec: 1 })]), shot([angle(["Mara"], { sec: 1 }), angle([], { sec: 9 })], { cut, location })];
    expect(faceProblems(pair("hard"), FIGHT)).toEqual([{ shot: 1, problem: expect.stringMatching(/^Ends on the face of Mara, and shot 2 opens on it again/) }]);
    for (const fine of [pair("continue"), pair("hard", "Street"), pair("hard", "Roof", [])]) expect(faceProblems(fine, FIGHT)).toEqual([]);
  });
  it("says nothing of a plan that does not say, or of a kind that is of faces", () => {
    expect(faceProblems([shot([angle(undefined), angle(undefined)])], FIGHT)).toEqual([]);
    const seen = [shot([angle(["Mara"]), angle(["Mara"]), angle(["Mara"])])], ctx = (film: { genre?: string; format?: string }) => ({ brief: "x", ...film, stylePackId: null, craft: craftFor({ ...film, modelId: KLING }), people: [{ name: "Mara" }] });
    expect(directionLints(seen, ctx({ genre: "action" })).some((row) => row.kind === "face")).toBe(true);
    for (const format of ["ugc-ad", "influencer", "product-demo", "explainer", "music-video", "photo-story"]) expect(directionLints(seen, ctx({ format })).some((row) => row.kind === "face"), format).toBe(false);
  });
});

describe("a kind told without faces, on a model whose clips are one view", () => {
  const ONE_VIEW = "minimax/hailuo-02", told = (film: Partial<StoryboardAsk>) => storyboardSystem(ask({ source: "script", ...film, limits: { min: 3, max: 10, durations: [], modelId: ONE_VIEW } }));
  it("is told of the film's shots, and never of the angles its shots do not have", () => {
    for (const film of [{ genre: "action" }, { genre: "chase" }, { genre: "sport" }, { genre: "drama" }, {}]) {
      const text = told(film);
      expect(text, JSON.stringify(film)).not.toMatch(/after the first angle|is seen in it: in the first angle/i); expect(text, JSON.stringify(film)).toMatch(/shots of (?:four|five) nobody's face|of the film's shots are told without one/);
      expect(text).toContain("It is one of the few shots that show a face: most of them do not.");
      for (const { instead } of craftFor({ ...film, modelId: ONE_VIEW })!.inOneView!) { expect(text).not.toContain(instead); expect(storyboardSystem(ask({ source: "script", ...film })), JSON.stringify(film)).toContain(instead); }
    }
  });
  it("is told how much of the film shows one", () => {
    const all = [1, 2, 3, 4].map((n) => shot([angle(["Mara"])], { location: `Place ${n}` }));
    expect(faceProblems(all, { most: 0.3 })[0]!.problem).toMatch(/^Somebody's face is seen for 100% of the time/);
  });
});

describe("a film whose voices are made apart", () => {
  it("starts each line of its example on the face of whoever says it, as it asks for", () => {
    for (const genre of [null, "drama", "comedy", "thriller", "romance", "documentary", "sci-fi"]) {
      const craft = craftFor({ genre, modelId: KLING, longestSec: 45, ownVoices: true })!, says = craft.example.angles.filter((row) => row.says);
      if (!craft.example.dialogue?.length) continue;
      expect(says.length, String(genre)).toBeGreaterThan(0); for (const row of says) expect(row.faces, `${genre}: ${row.says}`).toContain(craft.example.dialogue[0]!.who);
      expect(says.map((row) => row.says).sort()).toEqual(craft.example.dialogue.map((row) => row.line).sort());
    }
  });
});

describe("a film that is of somebody's face", () => {
  const film = (over: Parameters<typeof craftFor>[0]) => craftFor({ modelId: KLING, longestSec: 45, ...over })!;
  it("keeps it in view where they talk to us, whatever kind of story it is", () => {
    for (const genre of [null, "drama", "comedy", "documentary", "romance"]) {
      const craft = film({ genre, toUs: true });
      expect(craft.faces, String(genre)).toBeUndefined(); expect(craft.building.join(" ")).not.toContain("Let a face be rare"); expect(craft.checks).not.toContain(FACELESS_CHECK);
      expect(craft.firstFrame.picture).toContain("whoever talks to us looking into the lens"); expect(shotCraft({ craft: craft.id, angles: [{}] })?.checks).toBe(craft.checks);
      expect(film({ genre }).faces, String(genre)).toBeDefined();
    }
    expect(film({ format: "ugc-ad", toUs: true })).toEqual(film({ format: "ugc-ad" }));
  });
  it("keeps it where they are somebody's own people, in a fight too, and tells a fight without faces anywhere else", () => {
    for (const format of ["photo-to-life", "photo-story", "clip-cut", "clips-and-photos"]) {
      const craft = film({ format, genre: "action" });
      expect(craft.id, format).toBe("own-fight"); expect(craft.faces).toBeUndefined(); expect(craft.building.join(" ")).not.toContain("Tell it without their faces"); expect(craft.firstFrame.ask).toContain("their faces seen");
      expect(craft.fast).toBeDefined(); expect(shotCraft({ craft: craft.id, angles: [{}] })?.checks).not.toContain(FACELESS_CHECK);
    }
    for (const over of [{ genre: "action" }, { format: "music-video", genre: "action" }]) expect(film(over).faces).toEqual({ most: 0.3, each: 1 });
    // It is a fight still, and is asked for as one.
    expect(genreLine("action", film({ format: "photo-story", genre: "action" }))).toBe(genreLine("action", film({ genre: "action" })));
  });
});

describe("a kind that is told without faces", () => {
  const rare = ALL.filter((craft) => craft.faces);
  it("is a fight, a chase, sport or a story, and never a film whose people talk to us, are somebody's own, or are hardly there", () => {
    expect(rare.map((craft) => craft.id).sort()).toEqual(["action", "chase", "comedy", "documentary", "drama", "film", "romance", "sci-fi", "sport", "thriller"]);
  });
  it("shows it in an example that keeps to its own record", () => {
    for (const { id, example, faces } of rare) {
      expect(example.angles.every((row) => row.faces), id).toBe(true);
      const names = new Set(example.angles.flatMap((row) => row.faces ?? []));
      for (const name of names) expect(example.cast, id).toContain(name);
      expect(faceProblems([shot(example.angles.map(({ faces: seen, ...row }) => ({ ...row, faces: [...seen!] }) as ShotAngle))], faces!), id).toEqual([]);
    }
  });
  it("asks the planner whose face is seen, in every angle, and asks no other kind", () => {
    for (const source of ["idea", "script", "text"] as const) for (const modelId of [KLING, OTHER]) {
      const said = (film: Partial<StoryboardAsk>) => storyboardSystem(ask({ ...film, source, limits: { min: 3, max: 45, durations: [], modelId } }));
      for (const film of [{}, { genre: "action" }, { genre: "drama" }, { genre: "action", stylePackId: "painterly" }, { genre: "thriller", stylePackId: "watercolor" }]) {
        const text = said(film);
        expect(text, JSON.stringify(film)).toContain('"camera":"","faces":[""],"action":""'); expect(text, JSON.stringify(film)).toContain("faces: the names of those whose face is seen in it");
        expect(JSON.parse(`{${text.slice(text.lastIndexOf('"shots":['), text.lastIndexOf("}]") + 2)}}`).shots[0].angles.every((row: { faces?: unknown }) => Array.isArray(row.faces))).toBe(true);
        expect(text, JSON.stringify(film)).toContain(film.genre === "action" ? "seen from the side or three quarters, on whoever or whatever they are going for and never on us" : "can be known by it here, from the side or three quarters");
        expect(text, JSON.stringify(film)).not.toMatch(/(?:face|it) turned to us/);
      }
      for (const film of [{ format: "ugc-ad" }, { format: "influencer" }, { format: "explainer" }, { format: "music-video" }, { format: "photo-to-life" }, { format: "clip-cut" }, { genre: "commercial" }]) expect(said(film), JSON.stringify(film)).not.toMatch(/"faces"|faces:/);
    }
  });
  it("keeps what an angle shows through the reading over, said again or not", () => {
    const craft = craftFor({ genre: "action", modelId: KLING }), plan = [shot([angle(["Mara"], { action: "Mara runs" }), angle([], { action: "Voss falls" })])];
    expect(reviewPrompt(plan, [], { words: null, motion: 200 }, { craft })).toContain("sec, size, camera, faces, action, says");
    expect(reviewPrompt(plan, [], { words: null, motion: 200 }, { craft: craftFor({ format: "ugc-ad", modelId: KLING }) })).toContain("sec, size, camera, action, says");
    const edited = (angles: unknown[]) => applyPlanEdits(plan, parseReview(JSON.stringify({ edits: [{ shot: 1, angles }] }), 1)!, { words: null, motion: 200, fit: (text) => text })[0]!.angles!.map((row) => row.faces);
    expect(edited([{ sec: 2, action: "Mara runs" }, { sec: 2, action: "Voss is thrown" }])).toEqual([["Mara"], []]);
    expect(edited([{ sec: 2, action: "Mara runs", faces: [] }, { sec: 2, action: "Voss falls", faces: ["Voss"] }])).toEqual([[], ["Voss"]]);
    expect(edited([{ sec: 2, action: "Voss falls" }, { sec: 1, action: "Mara runs" }, { sec: 1, action: "Something new" }])).toEqual([[], ["Mara"], undefined]);
  });
  it("reads a plan that says it, and one that does not, as it always was", () => {
    const read = (row: object) => { const plan = parsePlan(JSON.stringify({ shots: [{ prompt: "They fight.", durationSec: 4, angles: [row] }] }), ["static"], planFieldRoom(null)); if ("error" in plan) throw new Error("unread"); return plan.shots[0]!.angles![0]!; };
    expect(read({ sec: 4, action: "Mara runs", faces: [""] }).faces).toEqual([]); expect(read({ sec: 4, action: "Mara runs" })).not.toHaveProperty("faces");
  });
});

describe("the check of a take", () => {
  it("looks for a face only where one is meant to be, and knows people by their clothes everywhere else", () => {
    const spec = { subjects: [{ label: "Mara", action: "" }], angles: [angle(["Mara"]), angle([])] };
    expect(facesChecked(spec.angles)).toMatch(/^faces: seen in these angles only \(Mara in 1\)\. Everywhere else/);
    expect(facesChecked([angle([])])).toMatch(/^faces: none is meant to be seen/); expect(facesChecked([angle(undefined)])).toBeNull();
    expect(criticChecklist(spec)).toContain("never count a face that is not seen against identity or cast");
    expect(criticChecklist({ ...spec, angles: [angle(undefined)] })).not.toContain("faces:");
    expect(fieldEdit("cast", spec)).toBe("Keep Mara easy to know by hair, build and clothes."); expect(fieldEdit("cast", { subjects: spec.subjects })).toBe("Keep Mara clearly visible.");
  });
});
