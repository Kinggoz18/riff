import { describe, expect, it } from "vitest";
import { criticChecklist, fieldEdit } from "../harness/critique.js";
import { parseAngles, type ShotAngle } from "../harness/spec.js";
import { anglesAsWritten, angleWords, fewerAngles, inOneView, openingOf } from "./angles.js";
import { craftFor } from "./craft.js";
import { directionLints, directShots } from "./direct.js";
import { asFaces, faceProblems, facesChecked, facesIn, facesPictured, NO_FACE, withFacesFirst } from "./faces.js";
import { GENRES, READ_GENRES, type GenreCraft } from "./genres.js";
import type { PlannedShot } from "./parse.js";
import { parsePlan } from "./parse.js";
import { applyPlanEdits, parseReview, reviewPrompt } from "./passes.js";
import { namedOnce, peopleOf } from "./people.js";
import { LOOK_LOCK_FACELESS_LINE, LOOK_LOCK_LINE, pictureRuleLines } from "./picture-rules.js";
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
    expect(facesPictured([angle(["Mara"]), angle([]), angle(["Mara"])], 2)).toBe("The face of Mara is turned to us, in clear light and near enough to make out every feature. Nobody else's face has to be seen.");
    expect(facesPictured([angle(["Mara"]), angle(["Voss"])], 2)).toMatch(/^The faces of Mara and Voss are turned to us, .*feature\.$/);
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
    expect(faceProblems(single, FIGHT)).toEqual([{ shot: 0, problem: expect.stringMatching(/^After the first angles somebody's face is seen for 67% .*: shot 1, angle 1; shot 2, angle 1\.$/) }]);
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
        expect(text, JSON.stringify(film)).toContain(film.genre === "action" ? "with that face turned to us" : "has it turned to us here");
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
