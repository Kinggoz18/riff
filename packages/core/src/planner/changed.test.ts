import { describe, expect, it } from "vitest";
import { criticChecklist } from "../harness/critique.js";
import { compileShot, namesThing } from "../harness/compile.js";
import { carriesOver, craftFor } from "./craft.js";
import { plannerCameraIds } from "./parse.js";
import { readScript } from "./script.js";
import { mergeScriptPlan, scriptPlanPrompt } from "./script-plan.js";
import { emptyMemory } from "../harness/memory.js";
import { parseShotSpec } from "../harness/spec.js";
import { referenceLegend } from "../provider/face.js";
import { carriedLooks, changedIn, changedClipLine, changedStillLine, looksEdited, looksFollowing, looksInPart, looksShown, turnedIn, turnsIn } from "./changed.js";
import { CARRY_MOST, lintCuts, restedCuts } from "./lint.js";
import { framedNotes, HOLD_FACE, HOLD_LOOK_IN_ANGLES } from "./names.js";
import { parsePlan } from "./parse.js";
import { pictureCheckPrompt, remakeLine } from "./picture-check.js";
import { takeContext } from "../harness/improve.js";
import { directShots } from "./direct.js";
import { peopleOf } from "./people.js";
import { LOOK_LOCK_LINE, OTHERS_LOCK_LINE, pictureRuleLines } from "./picture-rules.js";

const WHITE = "his skin, hair and vest chalk white, steam trailing from his shoulders";
const facts = { words: "Ivo runs at Mara.", full: 2, backs: [], object: false, identity: true };
const memory = () => ({ ...emptyMemory(), cast: ["Ivo", "Mara"].map((name) => ({ id: `cast_${name}`, name, kind: "person" as const, sourceId: null, references: [{ source: { type: "asset" as const, id: `ast_${name}` }, role: "identity" as const, strength: 1, character: name }], description: `${name} in an orange vest`, wardrobe: "", seen: { of: `ast_${name}`, short: `the ${name} one`, look: `${name}: black hair, orange vest` } })) }) as never;
const compiled = (over: Record<string, unknown>) => compileShot({ userText: "Ivo runs at Mara.", room: 4000, modelId: "kwaivgi/kling-v4.5-preview", memory: memory(), scope: "tied", ...over } as never).prompt;

describe("somebody who does not look as their own picture has them", () => {
  it("is drawn as the shot says, before any line that holds the others to theirs", () => {
    const lines = pictureRuleLines({ ...facts, changed: [{ label: "Ivo", look: WHITE }] });
    expect(lines[0]).toBe(changedStillLine({ label: "Ivo", look: WHITE })); expect(lines[0]).toContain("Only the face is taken from the attached picture.");
    expect(lines).toContain(OTHERS_LOCK_LINE); expect(lines).not.toContain(LOOK_LOCK_LINE);
    // Nobody else is there to hold, and nobody has changed.
    expect(pictureRuleLines({ ...facts, full: 1, changed: [{ label: "Ivo", look: WHITE }] })).not.toContain(OTHERS_LOCK_LINE);
    expect(pictureRuleLines(facts)).toEqual(pictureRuleLines({ ...facts, changed: [] })); expect(pictureRuleLines(facts)).toContain(LOOK_LOCK_LINE);
  });
  it("lends the picture model a face and nothing else", () => {
    const slots = ["Ivo", "Mara"].map((character) => ({ url: `https://files.example/${character}.png`, role: "identity" as const, strength: 1, character }));
    const legend = referenceLegend(null, slots, "", undefined, undefined, true, true, 0, ["ivo"]).split(/(?=Image \d)/);
    expect(legend[0]).toContain("only whose face this character has"); expect(legend[0]).not.toContain("skin tone, build and clothes");
    expect(legend[1]).toContain("the face, hair, skin tone, build and clothes");
  });
  it("is told to a picture and to a clip once, in place of how they look elsewhere", () => {
    const spec = { subjects: [{ castId: "cast_Ivo", label: "Ivo", action: "", changed: WHITE }, { castId: "cast_Mara", label: "Mara", action: "" }], angles: [{ sec: 2, action: "Ivo runs" }] };
    const still = compiled({ spec, still: true }), clip = compiled({ spec });
    expect(still).toContain(changedStillLine({ label: "Ivo", look: WHITE })); expect(clip).toContain(changedClipLine({ label: "Ivo", look: WHITE }));
    for (const said of [still, clip]) { expect(said).not.toMatch(/Ivo:? (?:in an|black hair)/); expect(said).toMatch(/Mara: /); }
    // A shot that carries on sends no picture of anybody, and names whoever has changed by name alone.
    expect(compiled({ spec: { ...spec, subjects: [{ label: "Ivo", action: "", changed: WHITE }] } })).toContain(changedClipLine({ label: "Ivo", look: WHITE }));
  });
  it("is not held to the first frame where their looks change while the clip runs", () => {
    const avatar = [{ source: { type: "avatar" as const, id: "ava_ivo" }, role: "identity" as const, strength: 1 }];
    expect(framedNotes(avatar, "ast_start", null, "in-angles", true)).toEqual([HOLD_FACE]); expect(framedNotes(avatar, "ast_start", null, "in-angles")).toEqual([HOLD_LOOK_IN_ANGLES]);
    expect(compiled({ spec: { subjects: [{ castId: "cast_Ivo", label: "Ivo", action: "", turns: true }], angles: [{ sec: 2, action: "Ivo runs" }] } })).toContain("Ivo, as the clip begins: Ivo: black hair, orange vest.");
  });
  it("is judged by the face alone, on the picture and on the take", () => {
    const spec = { subjects: [{ label: "Ivo", action: "", changed: WHITE }, { label: "Mara", action: "", turns: true }], angles: [{ sec: 2, action: "Ivo runs" }] };
    expect(criticChecklist(spec)).toMatch(/identity of Ivo: they are meant to look different.*Compare only the face/); expect(criticChecklist(spec)).toMatch(/identity of Mara: their looks are meant to change/);
    expect(pictureCheckPrompt({ kind: "shot", people: 2, castPictures: 2, changed: [WHITE] })).toContain("answer yes if they are NOT shown that way");
    expect(pictureCheckPrompt({ kind: "shot", people: 2, castPictures: 2 })).not.toContain("meant to look different");
  });
  it("is read from a plan and kept on the shot, and nothing is where nobody has changed", () => {
    const read = parsePlan(JSON.stringify({ shots: [{ prompt: "Ivo runs.", durationSec: 4, changed: [{ name: "Ivo", look: WHITE }, { name: "", look: "x" }, { name: "Mara" }], turns: ["Mara", "", { name: "Ivo", look: "as he always is" }] }, { prompt: "Mara waits.", durationSec: 4, changed: [], turns: [""] }] }), [], null);
    if ("error" in read) throw new Error("unreadable");
    expect(read.shots[0]).toMatchObject({ changed: [{ name: "Ivo", look: WHITE }], turns: [{ name: "Mara", look: "" }, { name: "Ivo", look: "as he always is" }] });
    expect(read.shots[1]).not.toHaveProperty("changed"); expect(read.shots[1]).not.toHaveProperty("turns");
    const spec = parseShotSpec({ subjects: [{ label: "Ivo", changed: ` ${WHITE}. ` }, { label: "Mara", turns: true }, { label: "Tom", changed: " ", turns: " " }, { label: "Bea", turns: "made of glass" }] });
    expect(changedIn(spec)).toEqual([{ label: "Ivo", look: WHITE }]); expect(turnsIn(spec)).toBe(true); expect(spec.subjects[2]).toEqual({ label: "Tom", action: "" }); expect(turnedIn(spec)).toEqual([{ label: "Bea", look: "made of glass" }]);
  });
});

describe("a thing the film keeps", () => {
  it("is not meant by every hand, eye or tail in it", () => {
    const props = [{ name: "black hand" }, { name: "stone door" }, { name: "glass eyes" }];
    for (const words of ["Nobody has an arm or a hand more than their own picture shows.", "He catches a trunk in each hand.", "Her eyes open."]) for (const prop of props) expect(namesThing(words, prop, props), `${prop.name}: ${words}`).toBe(false);
    expect(namesThing("One enormous black hand closes round its edge.", props[0]!, props)).toBe(true); expect(namesThing("The door breaks open.", props[1]!, props)).toBe(true);
  });
});

describe("shots that carry on", () => {
  it("rest on a cut after so many in a row, and start counting again", () => {
    const cuts = (list: string) => restedCuts([...list].map((c) => ({ cut: c === "c" ? ("continue" as const) : ("hard" as const) }))).map((shot) => (shot.cut === "continue" ? "c" : "h")).join("");
    expect(CARRY_MOST).toBe(2); expect(cuts("hccccccc")).toBe("hcchcchc"); expect(cuts("hcchcc")).toBe("hcchcc"); expect(cuts("hhhh")).toBe("hhhh");
  });
});

describe("a script that runs straight on", () => {
  const SCRIPT = "EXT. RIVERBED - DAY (11s)\nIvo's fist flies at Mara. She throws him over her shoulder.\n\nEXT. RIVERBED - CONTINUOUS (12s)\nIvo lands on her crossed arms. They trade blows, a hook, a palm, a knee.\n\nEXT. RIVERBED - SUNSET (10s)\nIvo and Mara drop out of the light and get up swinging.";
  const KLING = "kwaivgi/kling-v4.5-preview", read = readScript(SCRIPT);
  if (read.kind !== "script") throw new Error("not a script");
  const asked = (over: Record<string, unknown>) => scriptPlanPrompt(read.scenes, [], plannerCameraIds(), false, { genre: null, format: null, stylePackId: null, tone: null, limits: { min: 3, max: 45, durations: [], modelId: KLING, promptMax: null }, ...over } as never);
  const reply = (cut: "hard" | "continue") => ({ prompt: "", durationSec: 5, cameraPreset: null, mood: "", lighting: "", cut, references: [] });
  it("is told so where its kind may carry on, and is a cut where its writer moves in time", () => {
    expect(read.scenes.map((scene) => [scene.cut, scene.goesOn ?? false])).toEqual([[null, false], ["hard", true], ["hard", false]]);
    const fight = asked({ genre: "action" });
    expect(fight).toMatch(/Scene 2 \([^)]*runs straight on from the scene before/); expect(fight).toMatch(/Scene 3 \([^)]*starts on a hard cut/); expect(fight).toContain('With "continue" it starts on the very last frame');
    // Cut to a track, or one view to a clip: every shot is a view of its own, as it was.
    for (const other of [asked({ format: "music-video" }), asked({ genre: "action", limits: { min: 3, max: 8, durations: [], modelId: "some/other-model", promptMax: null } })]) { expect(other).toMatch(/Scene 2 \([^)]*starts on a hard cut/); expect(other).toContain("each on a hard cut"); expect(other).not.toContain("runs straight on"); }
  });
  it("joins its shots as the planner says there, and nowhere else", () => {
    const joins = (carry: boolean) => mergeScriptPlan(read.scenes, read.scenes.map((_scene, i) => ({ ...reply("continue"), from: { scene: i + 1, parts: [1, 2] } })) as never, null, { carry }).shots.map((shot) => shot.cut);
    expect(joins(true)[1]).toBe("continue"); expect(joins(true)[2]).toBe("hard"); expect(joins(false).slice(1)).toEqual(["hard", "hard"]);
  });
  it("keeps who has changed on the shots made from its words, and counts a turn where two rows are folded into one", () => {
    const changed = [{ name: "Ivo", look: WHITE }], from = (scene: number, parts: number[], over = {}) => ({ ...reply("hard"), from: { scene, parts }, ...over });
    const kept = mergeScriptPlan(read.scenes, [from(1, [1, 2]), from(2, [1, 2], { changed, turns: [{ name: "Mara", look: "made of glass" }] }), from(3, [1])] as never, null, { carry: true }).shots;
    expect(kept[1]).toMatchObject({ changed, turns: [{ name: "Mara", look: "made of glass" }] }); expect(kept[0]).not.toHaveProperty("changed");
    const one = readScript("Shot 1 (5s)\nIvo runs at Mara. He turns white and leaps.\n\nShot 2 (5s)\nMara waits by the water."); if (one.kind !== "script") throw new Error("not a script");
    const folded = mergeScriptPlan(one.scenes, [from(1, [1]), from(1, [2], { changed }), from(2, [1])] as never, null, {}).shots;
    expect(folded).toHaveLength(2); expect(folded[0]).toMatchObject({ turns: changed }); expect(folded[0]).not.toHaveProperty("changed");
  });
  it("is a cut into another place, however straight on it runs", () => {
    const on = (...headings: string[]) => { const read = readScript(headings.map((heading, i) => `${heading}\nIvo runs at Mara, blow number ${i + 1}, and she throws him.`).join("\n\n")); return read.kind === "script" ? read.scenes.map((scene) => scene.goesOn ?? false) : null; };
    expect(on("EXT. RIVERBED - DAY (11s)", "EXT. RIVERBED - CONTINUOUS (12s)", "EXT. PINE FOREST - CONTINUOUS (12s)", "EXT. RIVERBED - CONTINUOUS (12s)", "EXT. RIVERBED -- CONTINUOUS")).toEqual([false, true, false, false, true]);
    expect(on("INT. BAKERY - KITCHEN - NIGHT", "INT. BAKERY - KITCHEN - CONTINUOUS", "INT. BAKERY - SHOP - CONTINUOUS", "EXT. BAKERY - SHOP - CONTINUOUS")).toEqual([false, true, false, false]);
    expect(on("INT. HOUSE, HALL - LATE NIGHT (5s)", "INT. HOUSE, HALL (CONTINUOUS)")).toEqual([false, true]);
  });
  it("hears a cut its writer asks for over the heading", () => {
    const set = readScript(SCRIPT.replace("RIVERBED - CONTINUOUS (12s)", "RIVERBED (CONTINUOUS)")); expect(set.kind === "script" && set.scenes[1]!.goesOn).toBe(true);
    const cut = readScript(SCRIPT.replace("CONTINUOUS (12s)", "CONTINUOUS (12s) hard cut"));
    expect(cut.kind === "script" && cut.scenes[1]!.cut).toBe("hard"); expect(cut.kind === "script" && cut.scenes[1]!.goesOn).toBeUndefined();
  });
  it("is a fight's, a chase's, a match's or a story's, and never a song's, an advert's or a lesson's", () => {
    for (const genre of ["action", "chase", "sport", "drama", "comedy", "thriller", "romance", "documentary", "sci-fi"]) expect(carriesOver(craftFor({ genre, modelId: KLING })!), genre).toBe(true);
    const cut = [{ format: "music-video" }, { format: "explainer" }, { format: "ugc-ad" }, { format: "product-demo" }, { format: "photo-story" }, { format: "photo-to-life" }, { format: "clip-cut" }];
    // Nor where one of them holds a fight.
    for (const film of [{ genre: "commercial" }, ...cut, ...cut.map((film) => ({ ...film, genre: "action" }))]) expect(carriesOver(craftFor({ ...film, modelId: KLING })!), JSON.stringify(film)).toBe(false);
  });
});

describe("somebody who changes while a shot runs", () => {
  const GLASS = "all of him clear green glass, light bending through his chest", ivo = { castId: "cast_Ivo", label: "Ivo", action: "" }, mara = { castId: "cast_Mara", label: "Mara", action: "" };
  it("is told as they begin and as they end, in the clip alone", () => {
    const spec = { subjects: [{ ...ivo, changed: WHITE, turns: GLASS }], angles: [{ sec: 2, action: "Ivo runs" }] };
    expect(compiled({ spec })).toContain(`Ivo, as the clip begins: ${WHITE}. Ivo, by its end: ${GLASS}.`); expect(compiled({ spec, still: true })).not.toContain(GLASS);
    expect(compiled({ spec: { ...spec, subjects: [{ ...ivo, turns: GLASS }] } })).toContain(`Ivo, as the clip begins: Ivo: black hair, orange vest. Ivo, by its end: ${GLASS}.`);
  });
  it("is still so in a shot that carries on from it, said there or not", () => {
    expect(carriedLooks([ivo, mara], [{ ...ivo, turns: GLASS }, mara])).toEqual([{ ...ivo, changed: GLASS }, mara]);
    expect(carriedLooks([ivo], [{ ...ivo, changed: WHITE }])).toEqual([{ ...ivo, changed: WHITE }]); expect(carriedLooks([{ ...ivo, changed: GLASS }], [{ ...ivo, changed: WHITE }])[0]!.changed).toBe(GLASS);
    // Nobody wrote down into what: the frame it starts from shows it.
    expect(carriedLooks([ivo], [{ label: "ivo", turns: true }])[0]!.changed).toBe("exactly as the first frame shows them"); expect(carriedLooks([ivo], undefined)).toEqual([ivo]);
  });
  it("is as they became in the parts after the one they turn in", () => {
    const angles = ["Ivo runs at Mara", "his fist lands on her guard", "green glass spreads over Ivo's chest", "he lands on both feet"].map((action) => ({ action })), row = { ...ivo, changed: WHITE, turns: GLASS };
    expect([looksInPart(row, angles, 0, 2), looksInPart(row, angles, 2, 3), looksInPart(row, angles, 3, 4)]).toEqual([{ ...ivo, changed: WHITE }, row, { ...ivo, changed: GLASS }]); expect(looksInPart(ivo, angles, 1, 2)).toBe(ivo);
  });
  it("follows an edit into the shots that go straight on, as far as the first cut", () => {
    const film = (...shots: Array<[string, object[]]>) => shots.map(([cut, subjects], id) => ({ id, cut, spec: { subjects } })) as never as Array<{ id: number; cut: string; spec: { subjects: Array<typeof ivo> } }>;
    const after = (shots: ReturnType<typeof film>, who = [ivo]) => looksFollowing(shots, 0, who).map((row) => [row.shot.id, row.subjects]);
    const was = { ...ivo, changed: WHITE };
    // What he turns into now is how he begins next, and how he still is after that. Mara was not touched, and a cut is a picture of its own.
    expect(after(film(["hard", [{ ...ivo, turns: GLASS }, mara]], ["continue", [was, { ...mara, changed: WHITE }]], ["continue", [was, mara]], ["hard", [was]]))).toEqual([[1, [{ ...ivo, changed: GLASS }, { ...mara, changed: WHITE }]], [2, [{ ...ivo, changed: GLASS }, mara]]]);
    // Back to usual here, and so after; he turns again in the next one, which is all the one after that hears of.
    expect(after(film(["hard", [ivo]], ["continue", [{ ...was, turns: GLASS }]], ["continue", [{ ...ivo, changed: GLASS }]]))).toEqual([[1, [{ ...ivo, turns: GLASS }]]]);
    expect(after(film(["hard", [ivo]], ["hard", [was]]))).toEqual([]);
    expect(looksEdited([ivo, mara], [was, mara])).toEqual([was]); expect(looksEdited([was], [{ ...was, enters: true } as never])).toEqual([]); expect(looksEdited(undefined, [{ ...ivo, turns: GLASS }])).toHaveLength(1);
  });
  it("is carried through every shot joined by hand, and an edit in the middle one starts from there", () => {
    const joined = { join: { kept: true as const } }, shots = [{ cut: "hard", spec: { subjects: [{ ...ivo, turns: GLASS }] } }, { cut: "continue", spec: { subjects: [{ ...ivo, changed: WHITE }], ...joined } }, { cut: "continue", spec: { subjects: [ivo], ...joined } }];
    expect([0, 1, 2, 9].map((at) => looksShown<(typeof shots)[number]>(shots, at))).toEqual([[{ ...ivo, turns: GLASS }], [{ ...ivo, changed: GLASS }], [{ ...ivo, changed: GLASS }], []]);
    expect(looksFollowing(shots, 1, [ivo]).map((row) => row.subjects)).toEqual([[{ ...ivo, changed: GLASS }]]);
  });
  it("begins as the frame shows them where the person joined two shots, whatever this one was written with", () => {
    const own = { ...ivo, changed: WHITE };
    expect(carriedLooks([own], [{ ...ivo, turns: GLASS }], true)).toEqual([{ ...ivo, changed: GLASS }]); expect(carriedLooks([own], [ivo], true)).toEqual([ivo]); expect(carriedLooks([own], [mara], true)).toEqual([own]);
  });
});

describe("what is asked of a take where somebody has changed", () => {
  const cast = ["Ivo", "Mara"].map((name) => ({ id: name, name, kind: "person", references: [], description: `${name} in an orange vest`, pin: "auto" })) as never;
  it("holds an edit of it to how they look there, and lets whoever turns turn", () => {
    const said = takeContext({ cast, words: "Ivo runs at Mara", changed: [{ label: "Ivo", look: WHITE }] });
    expect(said).toContain(`Ivo: ${WHITE}.`); expect(said).not.toContain("Ivo in an orange vest"); expect(said).toContain("Mara: Mara in an orange vest.");
    const turning = takeContext({ cast, words: "Ivo runs at Mara", turning: ["Ivo"] });
    expect(turning).not.toContain("Ivo in an orange vest"); expect(turning).toContain("Keep Mara looking exactly the same"); expect(turning).toContain("Keep Ivo changing exactly as in the take");
    expect(takeContext({ cast, words: "Ivo runs at Mara", changed: [], turning: [] })).toBe(takeContext({ cast, words: "Ivo runs at Mara" }));
  });
  it("asks a remake for the face alone of whoever has changed", () => {
    const fault = [{ id: "identity" as const, what: "" }];
    expect(remakeLine(fault)).toContain("match their face, hair and clothes exactly"); expect(remakeLine(fault, true)).toContain("take only the face from the attached picture for whoever has changed"); expect(remakeLine(fault, true)).not.toContain("match their face, hair and clothes exactly");
  });
  it("keeps the words that say how, for somebody with a picture", () => {
    const people = peopleOf([{ name: "Ivo", pictured: true }, { name: "Mara", pictured: true }] as never), prompt = "Ivo swells to twice his size, with long white hair whipping, and swings.";
    const shot = (over: object) => ({ prompt, durationSec: 5, cameraPreset: null, mood: "", lighting: "", cut: "hard" as const, references: [], cast: ["Ivo"], ...over }), words = (over: object) => directShots([shot(over)], { who: people, brief: "Ivo fights Mara", people: [] } as never).shots[0]!.prompt;
    expect(words({ turns: [{ name: "Ivo", look: WHITE }] })).toContain("long white hair whipping"); expect(words({ changed: [{ name: "Ivo", look: WHITE }] })).toContain("long white hair whipping"); expect(words({})).not.toContain("white hair");
  });
});

describe("a shot that carries on with fewer people", () => {
  it("still does where its shots are runs, and is a cut where somebody new is in it", () => {
    const at = (cast: string[], cut: "hard" | "continue" = "continue") => ({ cast, cut, cameraPreset: null, framing: "wide" }), join = (cast: string[], carry: boolean) => lintCuts([at(["Ivo", "Mara"], "hard"), at(cast)], carry)[1]!.cut;
    expect([join(["Ivo"], true), join(["ivo", "Mara"], true), join(["Ivo", "Tom"], true), join(["Ivo"], false)]).toEqual(["continue", "continue", "hard", "hard"]); expect(lintCuts([at(["Ivo"])], true)[0]!.cut).toBe("hard");
  });
});
