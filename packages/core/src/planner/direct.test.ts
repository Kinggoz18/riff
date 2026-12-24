import { describe, expect, it } from "vitest";
import { briefGenre, directionLints, directShots, sceneFromShots, withoutShownWords, type DirectionContext } from "./direct.js";
import { cameraPresetForWords } from "./coherence.js";
import { SOAP_AFTER, SOAP_AFTER_PEOPLE, SOAP_BRIEF, SOAP_PLAN, SOAP_THIRD, SOAP_THIRD_PEOPLE } from "./direct.fixture.js";
import { planLints } from "./passes.js";
import type { PlannedShot } from "./parse.js";

const shot = (over: Partial<PlannedShot>): PlannedShot => ({ prompt: "Maya walks in.", durationSec: 4, cameraPreset: "static", mood: "", lighting: "", cut: "hard", references: [], ...over });
const kinds = (shots: readonly PlannedShot[], ctx: Parameters<typeof directionLints>[1], kind: string) => directionLints(shots, ctx).filter((row) => row.kind === kind);
const story = { brief: SOAP_BRIEF };

describe("the direction checks on a real plan", () => {
  it("flags the feeling words", () => {
    const found = kinds(SOAP_PLAN, story, "feeling").map((row) => row.shot);
    // Defiance, vulnerability, raw emotion, hope, "processing the revelation".
    for (const n of [3, 4, 5, 11, 13, 14]) expect(found).toContain(n);
  });

  it("flags tears and small facial moves", () => {
    const found = kinds(SOAP_PLAN, story, "micro").map((row) => row.shot);
    for (const n of [4, 5, 10, 11, 13]) expect(found).toContain(n);
  });

  it("counts the face close-ups: 7 of 15 is more than one in three", () => {
    const found = kinds(SOAP_PLAN, story, "portrait");
    expect(found.length).toBeGreaterThanOrEqual(2);
    expect(kinds(SOAP_PLAN, story, "alone").length).toBe(1);
  });

  it("flags the painted name, the empty shared place, the long slow shots and the hands", () => {
    expect(kinds(SOAP_PLAN, story, "sign").map((row) => row.shot)).toEqual([1]);
    expect(kinds(SOAP_PLAN, story, "scene").length).toBe(1);
    expect(kinds(SOAP_PLAN, { ...story, hasScene: true }, "scene").length).toBe(0);
    const pace = kinds(SOAP_PLAN, story, "pace").map((row) => row.shot);
    for (const n of [8, 12, 14, 15]) expect(pace).toContain(n);
    expect(kinds(SOAP_PLAN, story, "slow").length).toBeGreaterThanOrEqual(5);
    expect(kinds(SOAP_PLAN, story, "touch").map((row) => row.shot)).toContain(15);
    expect(kinds(SOAP_PLAN, story, "purpose").length).toBe(1);
  });

  it("flags a look into the lens in a conversation", () => {
    expect(kinds(SOAP_PLAN, story, "eyeline").map((row) => row.shot)).toContain(4);
  });

  it("fixes what it can for free, and the fixed plan passes its own checks", () => {
    const { shots, fixes } = directShots(SOAP_PLAN, story);
    expect(fixes.length).toBeGreaterThan(10);
    const after = directionLints(shots, { ...story, hasScene: true });
    for (const kind of ["feeling", "micro", "portrait", "sign", "slow", "pace", "eyeline", "alone"]) expect(after.filter((row) => row.kind === kind), kind).toEqual([]);
    const text = shots.map((row) => [row.prompt, row.motion, row.endState, row.blocking].join(" ")).join(" ");
    expect(text).not.toMatch(/Marco's Tacos|Lisa's Kitchen/);
    expect(text).not.toMatch(/\btears?\b|trembl|glisten|vulnerab|defian|raw emotion/i);
    // Nobody moves slowly. The camera may: the last shot still pulls back slowly.
    expect(shots.map((row) => [row.motion, row.endState, row.blocking].join(" ")).join(" ")).not.toMatch(/\bslow(?:ly)?\b/i);
    expect(shots.flatMap((row) => row.prompt.match(/(?:\S+ ){2}slow(?:ly)?\b/gi) ?? [])).toEqual(["pulling back slowly"]);
    // Shorter than the 86 seconds it came back with, and no shot was added or dropped.
    expect(shots).toHaveLength(15);
    expect(shots.reduce((sum, row) => sum + row.durationSec, 0)).toBeLessThan(80);
    // Every shot still says something a camera can film.
    for (const row of shots) expect(row.prompt.length).toBeGreaterThan(30);
    // Lines are never touched.
    expect(shots.map((row) => row.dialogue?.map(({ who, line }) => ({ who, line })))).toEqual(SOAP_PLAN.map((row) => row.dialogue?.map(({ who, line }) => ({ who, line }))));
  });

  it("takes the shared place from the establishing shot when the planner wrote none", () => {
    const scene = sceneFromShots(directShots(SOAP_PLAN, story).shots);
    expect(scene?.setting).toMatch(/food trucks/i);
    expect(scene?.setting).not.toMatch(/Tacos|Kitchen/);
    expect(scene?.lighting).toMatch(/golden hour/i);
  });
});

describe("tone from the brief", () => {
  it("a parody brief is comedy; a plain brief leaves the choice open", () => {
    expect(briefGenre(SOAP_BRIEF)).toBe("comedy");
    expect(briefGenre("A spoof of a perfume advert set in a chip shop")).toBe("comedy");
    expect(briefGenre("Two office workers argue like a political drama over the last doughnut")).toBe("comedy");
    expect(briefGenre("An infomercial parody for a self-stirring mug")).toBe("comedy");
    expect(briefGenre("A paper boat crosses a rainy city.")).toBeNull();
    expect(briefGenre("A widow reads her husband's last letter.")).toBeNull();
    // A printed comic is how a film is drawn, and says nothing of whether it is funny.
    for (const brief of ["A music video drawn like a printed comic. A courier races her own shadow.", "A comic book hero grows old.", "Panels of a comic come alive one by one.", "A comic about a cat.", "Drawn in a comic style: a chase.", "A comic artist loses her last pen.", "The weekly comic he drew for forty years.", "Comic villains queue for the bus."]) expect(briefGenre(brief), brief).toBeNull();
    for (const brief of ["A comic short about one man's battle with the flu.", "A darkly comic wake.", "Two thieves in a comic sketch about a safe that will not open.", "A comic story about a bakery.", "A comic romance between two traffic wardens."]) expect(briefGenre(brief), brief).toBe("comedy");
  });
});

describe("words in frame", () => {
  it("takes out lettering to be shown and keeps spoken lines", () => {
    expect(withoutShownWords("Two trucks, one red with 'Marco's Tacos' painted on the side, one blue with 'Lisa's Kitchen', at dusk.")).toBe("Two trucks, one red, one blue, at dusk.");
    expect(withoutShownWords('A neon sign reading "OPEN" above the door.')).toBe("A neon sign above the door.");
    expect(withoutShownWords('Maya says "We are open" and waves.')).toBe('Maya says "We are open" and waves.');
    expect(withoutShownWords('MAYA: "Come in."')).toBe('MAYA: "Come in."');
  });
});

describe("what the checks leave alone", () => {
  const close = [1, 2, 3, 4].map((n) => shot({ prompt: `Maya holds the bottle up to the lens, take ${n}.`, shotType: "close", cast: ["Maya"], motion: "Maya lifts the bottle.", durationSec: 6, purpose: "Show it" }));

  it("a presenter or product format keeps its close and single shots", () => {
    expect(kinds(close, { brief: "An ad", format: "ugc-ad" }, "portrait")).toEqual([]);
    expect(directShots(close, { brief: "An ad", format: "ugc-ad" }).shots.map((row) => row.shotType)).toEqual(["close", "close", "close", "close"]);
    const product = [shot({ prompt: "The bottle turns on a plinth.", shotType: "extreme-close", framing: "product", cast: [], motion: "It turns." })];
    expect(kinds(product, { brief: "A demo" }, "portrait")).toEqual([]);
  });

  it("a pasted script keeps its words and its timing", () => {
    const script = [shot({ prompt: "Lisa, eyes glistening with regret, turns slowly away.", durationSec: 9, shotType: "close", cast: ["Lisa"], motion: "Her jaw trembles as she turns slowly." })];
    const out = directShots(script, { brief: "", keepWords: true }).shots[0]!;
    expect(out.prompt).toBe(script[0]!.prompt);
    expect(out.durationSec).toBe(9);
    // The fields Riff filled in are still made filmable.
    expect(out.motion ?? "").not.toMatch(/trembl/);
  });

  it("a plan cut to a track keeps its lengths", () => {
    const held = [shot({ prompt: "The singer stands on the roof at dawn.", durationSec: 8, shotType: "close", cast: ["Singer"], motion: "She lifts the mic." })];
    expect(directShots(held, { brief: "A music video", format: "music-video", keepLengths: true }).shots[0]!.durationSec).toBe(8);
  });

  it("a shot with a line never gets shorter than the line, and lengths are ones the model makes", () => {
    const long = shot({ prompt: "Marco reads the recipe card aloud beside the truck.", durationSec: 12, shotType: "medium", cast: ["Marco"], dialogue: [{ who: "Marco", line: "Two cups of masa, one of lard, and a pinch of something my cousin will never tell you about." }], motion: "Marco reads." });
    const out = directShots([long], { brief: "x", limits: { min: 2, max: 15, durations: [5, 10] } }).shots[0]!;
    expect(out.durationSec).toBe(10);
    const quick = shot({ prompt: "Lisa stares at the card.", durationSec: 8, shotType: "close", cast: ["Lisa"], motion: "Lisa looks down at the card." });
    expect(directShots([quick], { brief: "x", limits: { min: 2, max: 15, durations: [] } }).shots[0]!.durationSec).toBe(3);
    expect(directShots([quick], { brief: "x", limits: { min: 5, max: 10, durations: [] } }).shots[0]!.durationSec).toBe(5);
  });

  it("slow goes, and a word made with it stays whole", () => {
    const stare = [shot({ prompt: "Tomi watches the slow-burning fuse, then slowly sits.", shotType: "medium", cast: ["Tomi"] }), shot({ prompt: "A slow-moving river.", shotType: "wide", cast: [] })];
    expect(directShots(stare, { brief: "Two rivals argue" }).shots.map((row) => row.prompt)).toEqual(["Tomi watches the slow-burning fuse, then sits.", "A slow-moving river."]);
  });
  it("slow stays when the brief asks for it", () => {
    const calm = [shot({ prompt: "Fog drifts slowly over the lake.", motion: "The fog drifts slowly.", shotType: "wide", cast: [] })];
    expect(directShots(calm, { brief: "A slow, calm morning on a lake" }).shots[0]!.prompt).toContain("slowly");
  });

  it("contact is moved out of a close shot", () => {
    const hug = [shot({ prompt: "Close-up as Ada hugs Ben tightly.", shotType: "close", framing: "close-up", cast: ["Ada", "Ben"], motion: "Ada hugs Ben." })];
    expect(kinds(hug, { brief: "x" }, "touch").length).toBe(1);
    const out = directShots(hug, { brief: "x" }).shots[0]!;
    expect(out.shotType).toBe("medium");
    expect(kinds([out], { brief: "x" }, "touch")).toEqual([]);
  });
});

describe("the same brief planned again: what the first rules did not cover", () => {
  const ctx = { brief: SOAP_BRIEF, genre: "comedy", hasScene: true, people: SOAP_AFTER_PEOPLE };

  it("the first rules held: no feeling, small acting, lettering or slow words, and one face close-up", () => {
    for (const kind of ["feeling", "micro", "sign", "slow", "portrait"]) expect(kinds(SOAP_AFTER, ctx, kind), kind).toEqual([]);
  });

  it("flags a person who speaks and appears but is in no cast and not among the characters, written as a twin", () => {
    const cast = kinds(SOAP_AFTER, ctx, "cast");
    expect(cast.some((row) => row.shot === 0 && /Ricardo/.test(row.problem))).toBe(true);
    for (const n of [12, 13, 15, 19]) expect(cast.map((row) => row.shot)).toContain(n);
    expect(kinds(SOAP_AFTER, ctx, "twin").map((row) => row.shot)).toEqual([12]);
  });

  it("flags a still camera in every shot, a full spin and a drop to the knees", () => {
    expect(kinds(SOAP_AFTER, ctx, "still")).toHaveLength(1);
    expect(kinds(SOAP_AFTER, ctx, "stunt").map((row) => row.shot)).toEqual([13, 14]);
  });

  it("fixes them for free", () => {
    const { shots, characters } = directShots(SOAP_AFTER, ctx);
    // Ricardo joins the characters with a look of his own, taken from the brother he is said to look like, and every shot he is in.
    expect(characters.map((row) => row.name)).toEqual(["Ricardo"]);
    expect(characters[0]!.look).toContain("grey hair slicked back");
    expect(characters[0]!.look).toContain("yellow apron");
    for (const n of [12, 13, 15, 19]) expect(shots[n - 1]!.cast).toContain("Ricardo");
    expect(shots[11]!.prompt).not.toMatch(/identical/i);
    // Everyone named in a shot's words is in its cast.
    expect(shots[0]!.cast).toEqual(["Maria"]);
    expect(shots[2]!.cast).toEqual(expect.arrayContaining(["Maria", "Frank"]));
    // At least one shot in six moves with an action, and never one with a staged recipe.
    const moving = shots.filter((row) => row.cameraPreset && row.cameraPreset !== "static");
    expect(moving.length).toBeGreaterThanOrEqual(3);
    expect(moving.every((row) => /push in/.test(row.cameraMotion ?? ""))).toBe(true);
    // The spin is a half turn and the drop is a kneel, so the later shots of her kneeling still follow.
    const words = shots.map((row) => `${row.prompt} ${row.motion ?? ""}`).join(" ");
    expect(words).not.toMatch(/360|full circle|knees buckle|drops straight down|drops to her knees/i);
    expect(shots[13]!.motion).toContain("turns halfway and back");
    expect(shots[12]!.prompt).toContain("kneels down");
    const after = directionLints(shots, { ...ctx, people: [...SOAP_AFTER_PEOPLE, ...characters] });
    for (const kind of ["cast", "twin", "still", "stunt", "purpose"]) expect(after.filter((row) => row.kind === kind), kind).toEqual([]);
    expect(shots).toHaveLength(19);
    expect(shots.map((row) => row.dialogue?.map(({ who, line }) => ({ who, line })))).toEqual(SOAP_AFTER.map((row) => row.dialogue?.map(({ who, line }) => ({ who, line }))));
  });

  it("a shot with no purpose gets one from its line or its action", () => {
    const bare: PlannedShot[] = SOAP_AFTER.map(({ purpose: _purpose, ...row }) => row);
    expect(kinds(bare, ctx, "purpose")).toHaveLength(1);
    const { shots } = directShots(bare, ctx);
    expect(shots[2]!.purpose).toMatch(/^Maria: That recipe is mine/);
    expect(shots[0]!.purpose).toMatch(/^Maria walks in from frame-left/);
    for (const row of shots) { expect(row.purpose).toBeTruthy(); expect(row.purpose!.length).toBeLessThanOrEqual(80); }
    // A purpose the planner or the review wrote is kept.
    expect(directShots(SOAP_AFTER, ctx).shots[0]!.purpose).toBe("Establish setting and Maria's arrival");
  });

  it("leaves other work alone: a staged fall, a format with its own camera, a script, a short plan", () => {
    const fall = [shot({ prompt: "Ada shoves Ben, who falls backwards onto the mat.", cast: ["Ada", "Ben"], recipe: "fall", motion: "Ben falls backwards.", purpose: "The shove" })];
    expect(kinds(fall, { brief: "x", hasScene: true }, "stunt")).toEqual([]);
    const unstaged = [shot({ prompt: "Ben faints and falls backwards onto the mat.", cast: ["Ben"], motion: "Ben falls backwards.", purpose: "The faint" })];
    expect(kinds(unstaged, { brief: "x", hasScene: true }, "stunt")).toHaveLength(1);
    expect(directShots(unstaged, { brief: "x", hasScene: true }).shots[0]!.recipe).toBe("fall");
    const eight = Array.from({ length: 8 }, (_, i) => shot({ prompt: `Maya walks to stall ${i + 1}.`, cast: ["Maya"], motion: "Maya walks over.", cameraMotion: "static", purpose: "Next stall" }));
    expect(kinds(eight, { brief: "x", format: "ugc-ad", hasScene: true }, "still")).toEqual([]);
    expect(kinds(eight, { brief: "x", keepWords: true, hasScene: true }, "still")).toEqual([]);
    expect(kinds(eight.slice(0, 6), { brief: "x", hasScene: true }, "still")).toEqual([]);
    expect(kinds(eight, { brief: "x", hasScene: true }, "still")).toHaveLength(1);
    expect(directShots(eight, { brief: "x", keepWords: true, hasScene: true }).shots.every((row) => row.cameraPreset === "static")).toBe(true);
    // A narrator is a voice, never a person to cast.
    const told = [shot({ prompt: "A mug on a desk.", cast: [], dialogue: [{ who: "Narrator", line: "This is a mug." }], purpose: "Show it" })];
    expect(kinds(told, { brief: "x", format: "explainer", hasScene: true }, "cast")).toEqual([]);
  });
});

describe("a third plan: prompts that open with the shot size", () => {
  const ctx = { brief: SOAP_BRIEF, genre: "comedy", hasScene: true, people: SOAP_THIRD_PEOPLE };
  const names = SOAP_THIRD_PEOPLE.map((row) => row.name);

  it("the listener put in frame is always one of the plan's people, never a word from the shot", () => {
    const { shots } = directShots(SOAP_THIRD, ctx);
    for (const row of shots) for (const who of row.cast ?? []) expect(names, `cast of "${row.prompt.slice(0, 40)}"`).toContain(who);
    const over = shots.filter((row) => /Seen over/.test(row.blocking ?? ""));
    expect(over.length).toBeGreaterThanOrEqual(3);
    for (const row of over) expect(row.blocking).toMatch(/Seen over (?:Marco|Linda)'s shoulder/);
    // Linda is frame-right, so the listener over whose shoulder she is seen is Marco, at the frame-left edge.
    expect(shots[10]!.blocking).toContain("Seen over Marco's shoulder: Marco at the frame-left edge");
  });

  it("the counts hold after the fixes: half or fewer alone, one shot in six moving, every shot with a camera", () => {
    const { shots } = directShots(SOAP_THIRD, ctx);
    const withPeople = shots.filter((row) => (row.cast ?? []).length > 0);
    expect(withPeople.filter((row) => row.cast!.length === 1).length).toBeLessThanOrEqual(Math.floor(withPeople.length / 2));
    // A move is a pick other than still, or camera words that move (shot 2 pans right, which no pick names).
    const moving = shots.filter((row) => (row.cameraPreset && row.cameraPreset !== "static") || !/^(?:static)?$/.test(row.cameraMotion ?? ""));
    expect(moving.length).toBeGreaterThanOrEqual(Math.floor(shots.length / 6));
    for (const row of shots) expect(row.cameraPreset, row.prompt.slice(0, 40)).toBeTruthy();
    const after = directionLints(shots, ctx);
    for (const kind of ["alone", "still", "cast"]) expect(after.filter((row) => row.kind === kind), kind).toEqual([]);
  });

  it("a shot that opens with its size is not read as a person on that side", () => {
    const two = [
      shot({ prompt: "Medium shot of Linda frame-right at the stall, looking camera-left.", cast: ["Linda"], shotType: "medium", dialogue: [{ who: "Linda", line: "You again." }], purpose: "a" }),
      shot({ prompt: "Medium shot of Marco frame-left, looking camera-right.", cast: ["Marco"], shotType: "medium", dialogue: [{ who: "Marco", line: "Me again." }], purpose: "b" }),
      shot({ prompt: "Close shot of Marco frame-left, looking camera-right.", cast: ["Marco"], shotType: "close", dialogue: [{ who: "Marco", line: "Always." }], purpose: "c" }),
    ];
    const { shots } = directShots(two, { brief: "x", hasScene: true });
    expect(shots.flatMap((row) => row.cast ?? []).every((who) => ["Linda", "Marco"].includes(who))).toBe(true);
    expect(JSON.stringify(shots)).not.toMatch(/Medium's|Close's/);
    // The editing check does not report the size word as a person changing sides either.
    expect(planLints(two).filter((row) => /Medium|Close/.test(row.problem) && /switches/.test(row.problem))).toEqual([]);
    // With nobody known to put in frame, a shot of one person is left as it is.
    const solo = [shot({ prompt: "Medium shot of Linda frame-right.", cast: ["Linda"], dialogue: [{ who: "Linda", line: "Hello?" }], purpose: "a" }), shot({ prompt: "Wide shot of Linda frame-right and a dog frame-left.", cast: ["Linda"], purpose: "b" })];
    expect(directShots(solo, { brief: "x", hasScene: true }).shots.map((row) => row.cast)).toEqual([["Linda"], ["Linda"]]);
  });

  it("camera words pick the move they name, so a shot is never left without a camera", () => {
    const ids = ["static", "push-in", "pull-out", "orbit-left", "orbit-right", "crane-up", "crane-down", "tilt-up", "pan-left", "handheld", "handheld-subtle", "dolly-zoom", "top-down"];
    expect(cameraPresetForWords("slow push in over 4 seconds", ids)).toBe("push-in");
    expect(cameraPresetForWords("Pulls back to reveal the lot", ids)).toBe("pull-out");
    expect(cameraPresetForWords("pan left with the truck", ids)).toBe("pan-left");
    expect(cameraPresetForWords("orbit right around the table", ids)).toBe("orbit-right");
    expect(cameraPresetForWords("handheld, following", ids)).toBe("handheld");
    expect(cameraPresetForWords("pan right following Marco's walk", [...ids, "pan-right"])).toBe("pan-right");
    // A move no pick names keeps its words and has no pick.
    expect(cameraPresetForWords("the camera spirals upward", ids)).toBeNull();
    expect(cameraPresetForWords("static", ids)).toBe("static");
    expect(cameraPresetForWords("push in", ["static"])).toBeNull();
  });
});

describe("small face acting is taken out of faces, and never out of the story", () => {
  const plain = (prompt: string, over: Partial<PlannedShot> = {}, stylePackId?: string) => directShots([{ prompt, durationSec: 5, cameraPreset: "static", mood: "", lighting: "", cut: "hard", references: [], purpose: "x", shotType: "medium", ...over } as PlannedShot], { format: "short-story", brief: "", ...(stylePackId ? { stylePackId } : {}) } as DirectionContext).shots[0]!;
  it("a page that tears, a fish that is swallowed, a misty river and a weeping willow are not crying", () => {
    for (const line of [
      "Anselm and Mira pull until the recipe sheet tears down the middle.",
      "Mira tears the recipe in half and drops both pieces on the table.",
      "The heron swallows the fish and folds its neck beside the old man.",
      "A misty river bend at dawn, a weeping willow on the far bank.",
      "A single leaf trembles on the water and drifts under the bridge.",
    ]) expect(plain(line).prompt, line).toContain(line.replace(/\.$/, ""));
    expect(plain("They pull the sheet between them.", { beats: ["They pull from both ends", "The sheet tears down the middle"] }).beats).toEqual(["They pull from both ends", "The sheet tears down the middle"]);
  });
  it("crying, a hard swallow and a quivering chin still go, and what is left still says who", () => {
    expect(plain("Mira stands by the truck. She wipes away a tear, then turns to the window.").prompt).toContain("She turns to the window.");
    expect(plain("The heron gulps, then folds its neck beside the old man.").prompt).toContain("The heron folds its neck beside the old man.");
    expect(plain("Mira grips the counter, her chin trembling, tears on her cheeks.").prompt).toMatch(/^Mira grips the counter\./);
    expect(plain("Mira lifts the letter. The paper trembles in her grip.").prompt).not.toContain("trembl");
    expect(plain("Mira swallows hard, hands on her hips.").prompt).not.toMatch(/swallow|Mira hands/);
  });
  it("a style that draws its faces may act with them; footage may not", () => {
    const line = "Juno looks up from the jar, her face dropping from a grin to open shock.";
    expect(plain(line, {}, "clay").prompt).toContain("her face dropping from a grin to open shock");
    expect(plain(line).prompt).not.toContain("shock");
  });
});
