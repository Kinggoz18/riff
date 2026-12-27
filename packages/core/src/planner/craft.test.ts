import { describe, expect, it } from "vitest";
import { angleTiming, craftFor, shotCraft, shotCraftOn, plannedFormat } from "./craft.js";
import { directShots, directionLints } from "./direct.js";
import type { PlannedShot } from "./parse.js";
import { applyPlanEdits, beatsPrompt, parseReview, planLints, reviewPrompt, shotsContext } from "./passes.js";
import { scriptPlanPrompt } from "./script-plan.js";
import { filmFacts, shownRules, storyboardSystem, type StoryboardAsk } from "./storyboard.js";
import { fitPromptLength } from "./lint.js";
import { planFieldRoom } from "./room.js";
import { standsStill, styleProfile } from "../styles/profile.js";
import { GENRES, READ_GENRES } from "./genres.js";
import { PLAN_TEMPLATES, planTemplate } from "./templates.js";
import { parsePlan } from "./parse.js";
import { readScript } from "./script.js";

// One model that follows a long list of timed shots, and one nothing is known of.
const KLING = "kwaivgi/kling-v4.5-preview", OTHER = "acme/image-to-video";
const ask = (over: Partial<StoryboardAsk> = {}): StoryboardAsk => ({ source: "idea", genre: "action", stylePackId: "cel", format: null, cameras: ["static", "push-in"], fields: planFieldRoom(null), limits: { min: 3, max: 45, durations: [], modelId: KLING }, ...over });

describe("how a kind of film is shot", () => {
  it("is asked of the genre, the style and the video model together", () => {
    expect(craftFor({ genre: "action", stylePackId: "cel", modelId: KLING })).toMatchObject({ angles: 10, bigMoves: true });
    expect(craftFor({ genre: "action", stylePackId: "cel", modelId: OTHER })).toMatchObject({ angles: 1, bigMoves: true });
    // Footage of a whole-body stunt warps on a model that is not known to hold one, and on this one it does not.
    expect(craftFor({ genre: "action", stylePackId: null, modelId: OTHER })).toMatchObject({ bigMoves: false });
    expect(craftFor({ genre: "action", stylePackId: null, modelId: KLING })).toMatchObject({ bigMoves: true });
  });
  it("is a scene's where nobody chose a kind, and each genre's own where somebody did", () => {
    for (const stylePackId of [null, "cel", "watercolor", "clay"]) {
      expect(craftFor({ stylePackId, modelId: KLING }), String(stylePackId)).toMatchObject({ id: "film", angles: 10, fast: null });
      for (const genre of ["drama", "comedy", "thriller", "romance", "documentary", "sci-fi"]) expect(craftFor({ genre, stylePackId, modelId: KLING }), `${genre} ${stylePackId}`).toMatchObject({ id: genre, angles: 10, fast: null });
    }
    // An ad style that only older projects have is planned in single views, as it was.
    expect(craftFor({ format: "talking-head", modelId: KLING })).toBeNull();
  });
  it("stages what a style cannot throw about as that film's scenes are staged", () => {
    for (const stylePackId of ["watercolor", "pixel"]) for (const genre of ["action", "sport", "chase"]) {
      expect(craftFor({ genre, stylePackId, modelId: KLING }), `${genre} ${stylePackId}`).toMatchObject({ id: "film", fast: null });
      expect(craftFor({ format: "short-story", genre, stylePackId, modelId: KLING })).toMatchObject({ id: "film" });
    }
    expect(craftFor({ format: "music-video", genre: "action", stylePackId: "watercolor", modelId: KLING })).toMatchObject({ id: "music-video" });
    for (const stylePackId of ["cel", "painterly", "clay"]) for (const genre of ["action", "sport", "chase"]) expect(craftFor({ genre, stylePackId, modelId: KLING })).toMatchObject({ id: genre });
  });
  it("is the format's before it is the genre's: a creator's ad for boxing gloves is a creator's ad", () => {
    for (const [format, id] of [["ugc-ad", "ugc-ad"], ["influencer", "influencer"], ["product-demo", "product-demo"]] as const) expect(craftFor({ format, genre: "action", stylePackId: null, modelId: KLING }), format).toMatchObject({ id });
    const OWN: Array<[format: string | null, id: string | null]> = [["explainer", "explainer"], ["music-video", "music-video"], ["short-story", "film"], ["photo-to-life", "photo-to-life"], ["photo-story", "photo-story"], ["clip-cut", "between-clips"], ["clips-and-photos", "between-clips"], ["talking-head", null], [null, "film"]];
    for (const [format, id] of OWN) {
      expect(craftFor({ format, genre: null, stylePackId: null, modelId: KLING })?.id ?? null, String(format)).toBe(id);
      // A fight is one in any of them, with the faces of somebody's own people left in view. Any other genre is a story's or a film's own, and never makes a kind of its own into another.
      expect(craftFor({ format, genre: "action", stylePackId: null, modelId: KLING }), String(format)).toMatchObject({ id: planTemplate(format)?.ownPeople ? "own-fight" : "action", fast: { is: "a fight" } });
      for (const genre of ["sport", "chase", "commercial", "drama"]) expect(craftFor({ format, genre, stylePackId: null, modelId: KLING })?.id ?? null, `${format} ${genre}`).toBe(format === null || format === "short-story" ? genre : id);
    }
    expect(craftFor({ genre: "commercial", modelId: KLING })).toMatchObject({ id: "commercial" });
  });
  it("tells footage, and a render that moves as smoothly, its own camera, and a drawn, painted, pixel or clay film its style's", () => {
    // What only a camera in the place can do. Flat artwork is cut to the next picture where footage would do it.
    const ONLY_FILMED = /\b(?:orbits?|cranes?|circles|circling|hand-?held|shakes|shaking|sways|swings|comes round|whips|runs backwards|never locked off|a frame that is locked off|a camera that is locked off)\b/i;
    for (const film of [{ format: "ugc-ad" }, { format: "influencer" }, { format: "product-demo" }, { genre: "commercial" }, { format: "explainer" }, { format: "music-video" }, { format: "photo-story" }, { genre: "drama" }, { genre: "thriller" }, { genre: "documentary" }, { genre: "sci-fi" }, {}]) {
      const plain = craftFor({ ...film, modelId: KLING })!;
      for (const stylePackId of ["realistic", "realistic-3d"]) expect(craftFor({ ...film, stylePackId, modelId: KLING })!.motion, `${plain.id} ${stylePackId}`).toBe(plain.motion);
      for (const stylePackId of ["cel", "anime", "comic", "caricature", "watercolor", "painterly", "pixel", "clay"]) {
        const drawn = craftFor({ ...film, stylePackId, modelId: KLING })!, { inAngles } = styleProfile(stylePackId), where = `${plain.id} ${stylePackId}`;
        expect(drawn.id, where).toBe(plain.id);
        expect(drawn.building.join(" "), where).toContain(inAngles!.rule);
        expect([...drawn.building, ...drawn.review, drawn.motion, drawn.livelier, drawn.cameraLike, ...drawn.example.angles.map((angle) => angle.camera)].join(" ").replace(inAngles!.rule, "").match(ONLY_FILMED)?.[0] ?? null, where).toBeNull();
        // A slower style is cut no faster than its pictures can be looked at.
        expect(drawn.angleSec, where).toBeGreaterThanOrEqual(inAngles!.leastSec);
        expect(drawn.building.join(" ").includes(plain.lengths!), where).toBe(!inAngles!.slow && plain.angleSec >= inAngles!.leastSec);
        // Its example is cut at the pace it is told, and shows nothing for less time than the style can.
        const mean = (craft: typeof drawn) => craft.example.angles.reduce((sum, angle) => sum + angle.sec, 0) / craft.example.angles.length;
        const pace = mean(drawn) / mean(plain) / Math.max(1, inAngles!.leastSec / plain.angleSec);
        expect(pace, where).toBeGreaterThan(0.95);
        expect(pace, where).toBeLessThan(inAngles!.slow ? 1.25 : 1.05);
        expect(Math.min(...drawn.example.angles.map((angle) => angle.sec)), where).toBeGreaterThanOrEqual(inAngles!.slow ? 2 : 0);
      }
    }
  });
  it("shows a joke, and a photo that comes alive, with a camera that stands still, in every style", () => {
    for (const stylePackId of ["cel", "anime", "comic", "caricature", "watercolor", "painterly", "pixel", "clay"]) {
      const cameras = (film: Parameters<typeof craftFor>[0]) => craftFor({ ...film, stylePackId, modelId: KLING })!.example.angles.map((angle) => standsStill(angle.camera));
      expect(cameras({ genre: "comedy" }).slice(0, 3), stylePackId).toEqual([true, true, true]);
      expect(cameras({ format: "photo-to-life" }), stylePackId).toEqual([true]);
      expect(cameras({ genre: "drama" }), stylePackId).toContain(false);
    }
  });
  it("tells a kind that is one view nothing of cutting to the next, in any style", () => {
    for (const format of ["photo-to-life", "clip-cut", "clips-and-photos"]) for (const stylePackId of ["cel", "anime", "comic", "caricature", "watercolor", "painterly", "pixel", "clay"]) {
      const said = craftFor({ format, stylePackId, modelId: KLING })!.building.join(" ");
      expect(said, `${format} ${stylePackId}`).toContain(styleProfile(stylePackId).inAngles!.view);
      expect(said, `${format} ${stylePackId}`).not.toMatch(/\bcut (?:to|from) (?:the next|a bigger|painting)|each angle is/i);
    }
  });
  it("gives everybody who speaks shots of their own where Riff makes the voices itself, since it can match one person's lips to them in a clip", () => {
    for (const film of [{}, ...["drama", "comedy", "thriller", "romance", "documentary", "sci-fi"].map((genre) => ({ genre }))]) for (const stylePackId of [null, "cel", "watercolor"]) {
      const [spoken, apart] = [false, true].map((ownVoices) => craftFor({ ...film, stylePackId, modelId: KLING, ownVoices })!) as [NonNullable<ReturnType<typeof craftFor>>, NonNullable<ReturnType<typeof craftFor>>], where = `${spoken.id} ${stylePackId}`;
      expect(spoken.building.join(" "), where).toContain("runs on over the one who hears it");
      expect(apart.building.join(" "), where).not.toContain("runs on over the one who hears it");
      expect(apart.building.join(" "), where).toContain("one person speaks in each shot");
      expect([apart.building.length, apart.shot.splitIf.length], where).toEqual([spoken.building.length, spoken.shot.splitIf.length + 1]);
      // Its example has one speaker too, and the rest of it is the same.
      expect(new Set((apart.example.dialogue ?? []).map((row) => row.who)).size, where).toBeLessThanOrEqual(1);
      expect(apart.example.angles.flatMap((angle) => angle.says ?? []), where).toEqual((apart.example.dialogue ?? []).map((row) => row.line));
      expect(apart.example.angles.map((angle) => angle.action), where).toEqual(spoken.example.angles.map((angle) => angle.action));
    }
    // One person speaks in most shots of these already, or a fight shouts over its own blows.
    for (const film of [{ genre: "action" }, { genre: "sport" }, { format: "ugc-ad" }, { format: "influencer" }, { format: "explainer" }, { format: "product-demo" }, { format: "music-video" }]) expect(craftFor({ ...film, modelId: KLING, ownVoices: true }), JSON.stringify(film)).toEqual(craftFor({ ...film, modelId: KLING }));
    // The planner is told so whatever the shots come from, and so is whoever reads the plan over.
    const said = (over: Partial<StoryboardAsk>) => storyboardSystem(ask({ genre: "drama", stylePackId: null, ...over }));
    for (const source of ["idea", "script", "text"] as const) { expect(said({ source, ownVoices: true }), source).toContain("whoever answers has the next shot"); expect(said({ source }), source).not.toContain("whoever answers has the next shot"); }
    expect(filmFacts({ genre: "drama", ownVoices: true }, { min: 3, max: 45, modelId: KLING }).join(" ")).toContain("whoever answers has the next shot");
  });
  it("leaves no gap in what it says, in any style", () => {
    for (const row of [...GENRES, ...READ_GENRES]) for (const stylePackId of [null, "cel", "watercolor", "clay"]) expect(craftFor({ genre: row.id, stylePackId, modelId: KLING })!.building.every((rule) => rule.length > 20 && !/[{}]/.test(rule)), `${row.id} ${stylePackId}`).toBe(true);
    for (const row of PLAN_TEMPLATES) for (const stylePackId of [null, "cel", "watercolor", "clay"]) expect(craftFor({ format: row.id, stylePackId, modelId: KLING })!.building.every((rule) => rule.length > 20 && !/[{}]/.test(rule)), `${row.id} ${stylePackId}`).toBe(true);
  });
  it("never cuts inside a photo that comes alive, or a take that goes between somebody's own clips", () => {
    for (const format of ["photo-to-life", "clip-cut", "clips-and-photos"]) for (const modelId of [KLING, OTHER, "google/veo-3.1"]) expect(craftFor({ format, modelId }), `${format} ${modelId}`).toMatchObject({ angles: 1 });
    expect(storyboardSystem(ask({ format: "photo-to-life", genre: null, stylePackId: null }))).toContain("in one view that is never cut");
  });
  it("cuts no finer and holds no longer than the video model does", () => {
    const on = (modelId: string, film: Parameters<typeof craftFor>[0] = { genre: "sport" }) => craftFor({ ...film, modelId })!;
    // Whole seconds, six at most and fifteen seconds in all, in a field of its own.
    expect(on("fal-ai/kling-video/o3/standard/reference-to-video")).toMatchObject({ angles: 6, wholeSeconds: true, angleSec: 1.5, angleLeastSec: 1, runSec: 15 });
    expect(on("google/veo-3.1")).toMatchObject({ angles: 4, wholeSeconds: true, angleSec: 2, angleLeastSec: 2, runSec: 8 });
    // Its maker asks for fast action as clips of their own, and holds several shots of anything else.
    expect(on("bytedance/seedance-2.0")).toMatchObject({ angles: 1 });
    expect(on("bytedance/seedance-2.0", { format: "ugc-ad" })).toMatchObject({ angles: 6, angleSec: 2, angleLeastSec: 2, wholeSeconds: false });
    // What a model's own schema gives as its longest clip comes before what is known of its family.
    expect(on(KLING, { genre: "sport", longestSec: 10 }).runSec).toBe(10);
    // One view to a clip is no shorter than its kind asks: nothing is cut inside it.
    expect(on(OTHER)).toMatchObject({ angles: 1, angleLeastSec: 0.8, runSec: 15 });
  });
  it("lets a scene run for as long as the model can go on cutting it, where its kind is worth that", () => {
    const run = (film: Parameters<typeof craftFor>[0], modelId = KLING, longestSec: number | null = 45) => craftFor({ ...film, modelId, longestSec })!;
    // Ten angles of three seconds. The same model held to another's fifteen, a model that holds fewer angles, and one nobody knows.
    expect(run({ genre: "drama" })).toMatchObject({ runSec: 30, runsLong: true, oneTakeSec: 45 });
    expect(run({ genre: "drama" }, KLING, 15)).toMatchObject({ runSec: 15, runsLong: false, oneTakeSec: null });
    expect(run({ genre: "drama" }, "alibaba/happy-wan/reference-to-video")).toMatchObject({ runSec: 18, runsLong: true });
    // Where nothing says how long its clips may be, no more is planned than would be sent.
    expect(run({ genre: "thriller" })).toMatchObject({ runSec: 32 }); expect(run({ genre: "thriller" }, KLING, null)).toMatchObject({ runSec: 30, oneTakeSec: null });
    expect(run({ genre: "drama" }, OTHER)).toMatchObject({ angles: 1, runSec: 15, runsLong: false, oneTakeSec: null });
    // These are spent, or cut quicker than that, whatever the model could hold.
    for (const film of [{ genre: "action" }, { genre: "chase" }, { genre: "sport" }, { genre: "commercial" }, { format: "music-video" }, { format: "photo-story" }, { format: "photo-to-life" }]) expect(run(film), JSON.stringify(film)).toMatchObject({ runsLong: false, oneTakeSec: null });
    // Every kind follows the model: no longer clip ever makes a shorter scene, and none is longer than its clip.
    for (const film of [{}, ...GENRES.map((row) => ({ genre: row.id })), ...PLAN_TEMPLATES.map((row) => ({ format: row.id }))]) {
      const craft = craftFor({ ...film, modelId: KLING });
      if (!craft) continue;
      const runs = [5, 8, 10, 15, 20, 30, 45, 60].map((longestSec) => { const { runSec } = run(film, KLING, longestSec); expect(runSec, JSON.stringify(film)).toBeLessThanOrEqual(longestSec); return runSec; });
      expect(runs, JSON.stringify(film)).toEqual([...runs].sort((a, b) => a - b));
    }
    // Where each person's lips are matched to a voice made apart, whoever answers has a shot of their own.
    expect(run({ genre: "drama", ownVoices: true })).toMatchObject({ runSec: 15, runsLong: false });
  });
  it("tells the planner when a long scene is worth its time, and never to fill it", () => {
    const said = (film: Partial<StoryboardAsk>, max: number) => storyboardSystem(ask({ stylePackId: null, ...film, limits: { min: 3, max, modelId: KLING } }));
    expect(said({ genre: "drama" }, 45)).toContain("A scene of up to about 30 seconds is one shot"); expect(said({ genre: "drama" }, 45)).toContain("none is drawn out to fill the time");
    expect(said({ genre: "drama" }, 45)).toContain("in a single take, with no cut in it, is one shot of up to 45 seconds");
    // "So is one that needs more than ten angles" is said of a scene that is two shots: nothing may stand between them.
    expect(said({ genre: "drama" }, 45)).toContain("a longer one is two. So is one that needs more than 10 angles.");
    for (const quiet of [said({ genre: "drama" }, 15), said({ genre: "action" }, 45)]) { expect(quiet).not.toContain("drawn out to fill"); expect(quiet).not.toContain("single take"); }
  });
  it("asks for real weight only of footage", () => {
    expect(craftFor({ genre: "chase", modelId: KLING })!.building.join(" ")).toContain("It is real life");
    expect(craftFor({ genre: "chase", stylePackId: "cel", modelId: KLING })!.building.join(" ")).not.toContain("It is real life");
  });
  it("says what a shot was planned as, and nothing of one planned before there were such kinds", () => {
    expect(plannedFormat(null, { craft: "ugc-ad" })).toBe("ugc-ad");
    expect(plannedFormat("short-story", { craft: "ugc-ad" })).toBe("short-story");
    // Sport is a genre's, and a shot with no record of its own is any film's.
    for (const spec of [{ craft: "sport" }, {}, null, undefined]) expect(plannedFormat(null, spec)).toBeNull();
  });
  it("stays with a shot, whatever is chosen for its film since", () => {
    const angles = RUN.angles!;
    expect(shotCraft({ angles, craft: "ugc-ad" })?.id).toBe("ugc-ad");
    expect(shotCraft({ angles, craft: "sport" })?.id).toBe("sport");
    // The first shots that had angles were a fight's, and did not say so.
    expect(shotCraft({ angles })?.id).toBe("action");
    expect(shotCraft({ angles, craft: "nothing-riff-knows" })?.id).toBe("action");
    for (const spec of [{ craft: "sport" }, { angles: [], craft: "sport" }, null, undefined]) expect(shotCraft(spec)).toBeNull();
    expect(shotCraftOn({ angles, craft: "ugc-ad" }, { modelId: KLING })).toMatchObject({ id: "ugc-ad", angles: 10 });
    expect(shotCraftOn({ angles, craft: "ugc-ad" }, { modelId: KLING, stylePackId: "cel" })).toMatchObject({ id: "ugc-ad", motion: PLAN_TEMPLATES.find((row) => row.id === "ugc-ad")!.craft!.styled!.motion });
    expect(shotCraftOn({ angles, craft: "sport" }, { modelId: KLING, stylePackId: "watercolor" })).toBeNull();
    // Every kind a film can be planned as is one its shots can be read back as.
    for (const film of [...PLAN_TEMPLATES.map((row) => ({ format: row.id })), ...[...GENRES, ...READ_GENRES].map((row) => ({ genre: row.id })), {}]) { const { id } = craftFor({ ...film, modelId: KLING })!; expect(shotCraft({ angles, craft: id })?.id).toBe(id); }
    // Cut already, it is spoken of as cut, also where no model is named or the one that is makes one view to a clip.
    expect(shotCraftOn({ angles, craft: "ugc-ad" }, { modelId: null })?.angles).toBe(angles.length);
  });
});

describe("a film whose writer has already cut it", () => {
  const LIST = "Shot 1 (4s)\nWide. The harbour at dawn, one boat coming in.\nShot 2 (3s)\nClose on Marit's hands tying the rope.\nShot 3 (5s)\nShe looks up. MARIT: \"You're late.\"";
  const briefed = (text: string, film: Partial<StoryboardAsk> = {}) => { const read = readScript(text); if (read.kind !== "script") throw new Error("not a script"); return scriptPlanPrompt(read.scenes, [], ["static"], false, { stylePackId: null, limits: { min: 3, max: 45, modelId: KLING }, ...film }); };
  it("keeps each of its shots one view, whatever the model can cut", () => {
    for (const film of [{}, { genre: "drama" }, { format: "explainer" }, { genre: "commercial" }]) {
      const said = briefed(LIST, film);
      expect(said, JSON.stringify(film)).toContain("Return one shot for each scene, in order.");
      expect(said, JSON.stringify(film)).toContain("exactly one");
      expect(said, JSON.stringify(film)).not.toMatch(/room for|cut inside between|cut inside on|and cuts inside it/);
    }
    // Where only some of it is written so, those are the ones that stay whole.
    const mixed = briefed(`${LIST}\nScene 4 (9s)\nIn the shed they mend the net together and do not speak of the storm.`);
    expect(mixed).toContain("Scene 1 (one angle for all of it, as its writer made it one shot; 4 seconds in all)");
    expect(mixed).toContain("Scene 4 (9 seconds in all, room for about 4 angles");
  });
  it("lets one that asks for quick cuts have them, and leaves a fight a run of blows", () => {
    expect(briefed("Shot 1 (6s)\nFast cuts: hooves, a whip, the finish line.\nShot 2 (4s)\nThe horse stops.")).toContain("Scene 1 (6 seconds in all, room for about 2 angles");
    const fight = briefed("Shot 1 (6s)\nMara vaults the wall and kicks the giant.\nShot 2 (5s)\nIt throws her through a door.", { genre: "action", stylePackId: "cel" });
    expect(fight).toContain("room for about 4 angles");
    expect(fight).not.toContain("one angle for all of it");
  });
  it("may ask for one take with no cut in it", () => {
    for (const film of [{ genre: "drama" }, {}, { format: "music-video" }]) expect(storyboardSystem(ask({ genre: null, stylePackId: null, ...film }))).toContain("Asked for one take with no cuts in it");
  });
});

it("a line of a fight is timed at the pace fights are spoken at until the film has a voice of its own", () => {
  const craft = craftFor({ genre: "action", stylePackId: "cel", modelId: KLING });
  expect(angleTiming(craft)).toEqual({ leastSec: 0.8, pace: 4, fast: true });
  expect(angleTiming(craft, 2.6)).toEqual({ leastSec: 0.8, pace: 2.6, fast: true });
  // Nobody is thrown about in somebody's own video.
  expect(angleTiming(craftFor({ format: "ugc-ad", modelId: KLING }))).not.toHaveProperty("fast");
  expect(angleTiming(null)).toEqual({ leastSec: 0.8, pace: null });
});

describe("the brief for a fight", () => {
  it("says what a shot is, and nowhere asks for a pose, a still camera or a last view", () => {
    for (const source of ["idea", "script", "text"] as const) {
      const said = storyboardSystem(ask({ source }));
      expect(said).toContain("up to 10 angles, about one for every 1.7 seconds, the exchanges long and the details short");
      expect(said).toContain('"angles":[{"sec"');
      // A raised hand and a staff, with nobody told which hand held it, was drawn as a man with three.
      expect(said).toContain("what every body is doing and which hand holds what");
      // A view of the empty place is one of a run's angles: a clip that starts from it never learns what anyone looks like.
      expect(said).toContain("a view of the place alone, or of one of them, is a later angle and never a shot of its own");
      for (const old of ["starting pose", "before anything has happened", "endState", "One simple move at most", "hardly any while someone speaks", "The camera only holds", "one speaker in each shot"]) expect(said, `${source}: ${old}`).not.toContain(old);
    }
  });
  it("makes a scene two clips when it needs more angles than the model's clip holds", () => {
    expect(storyboardSystem(ask({ source: "script" }))).toContain("So is one that needs more than 10 angles to show its blows: cut it in the middle of a move.");
  });
  it("opens and ends a shot on a move and never on someone talking, and its example does", () => {
    expect(storyboardSystem(ask({ source: "script" }))).toContain("no line starts in its first one or its last");
    const example = JSON.parse(storyboardSystem(ask()).split('"shots":').at(-1)!)[0] as { angles: Array<{ says?: string }> };
    expect(example.angles.some((angle) => angle.says)).toBe(true);
    for (const edge of [example.angles[0], example.angles.at(-1)]) expect(edge).not.toHaveProperty("says");
  });
  it("asks for the moves themselves and for the hit on the body, and its example shows both", () => {
    for (const modelId of [KLING, OTHER]) {
      const said = storyboardSystem(ask({ source: "script", limits: { min: 3, max: modelId === KLING ? 45 : 8, durations: [], modelId } }));
      expect(said, modelId).toContain("one angle holds three to five linked moves in their order");
      expect(said, modelId).toContain("The heaviest blow of each exchange is seen where it lands");
      expect(said, modelId).toContain("move by move in the order it is seen");
      // One wide angle was given ten events, the heaviest cut of the film among them.
      expect(said, modelId).toContain("and never more: what follows is the next angle");
      expect(said, modelId).toContain("the blows never do");
    }
    const example = JSON.parse(storyboardSystem(ask()).split('"shots":').at(-1)!)[0] as { angles: Array<{ sec: number; size: string; action: string }> };
    const exchange = example.angles.find((angle) => angle.action.split(";").length >= 4)!, details = example.angles.filter((angle) => angle.sec < 1);
    expect(exchange).toMatchObject({ size: "medium" });
    expect(exchange.sec).toBeGreaterThanOrEqual(2);
    expect(details.length).toBeGreaterThanOrEqual(2);
    // The blow that ends the exchange is seen on the body it lands on, near.
    expect(example.angles[example.angles.indexOf(exchange) + 1]).toMatchObject({ size: "close", action: expect.stringMatching(/lands in the side of its head/) });
  });
  it("says how many angles the seconds hold, so a scene is not cut into more than can be seen", () => {
    expect(storyboardSystem(ask({ source: "script" }))).toContain("about one for every 1.7 seconds of durationSec and at most 10");
    const scenes = [{ text: "Mara vaults the wall.\nMARA: \"Late.\"", durationSec: 6, cut: null, endState: null }] as never;
    const said = scriptPlanPrompt(scenes, [], ["static"], false, { genre: "action", stylePackId: "cel", limits: { min: 3, max: 45, modelId: KLING } });
    expect(said).toContain("Scene 1 (6 seconds in all, room for about 4 angles)");
    expect(said).toMatch(/\[2\] \(0\.\d s to say\) MARA: "Late\."/);
    // A long line is told, where it stands, to leave its speaker. A model whose clip is one view has nowhere to cut to.
    const long = [{ text: "MARA: \"You came a very long way to be thrown off my roof tonight.\"\nMara vaults the wall.", durationSec: 6, cut: null, endState: null }] as never;
    const briefed = (modelId: string) => scriptPlanPrompt(long, [], ["static"], false, { genre: "action", stylePackId: "cel", limits: { min: 3, max: 45, modelId } });
    expect(briefed(KLING)).toMatch(/\[1\] \(3\.\d s to say: starts in one angle and runs on over the next one\) MARA:/);
    expect(briefed(OTHER)).toMatch(/\[1\] \(3\.\d s to say\) MARA:/);
    // A quieter kind holds fewer in the same time, and its speaker may stay on screen for one of its own angles.
    const quiet = (blocks: typeof scenes) => scriptPlanPrompt(blocks, [], ["static"], false, { genre: "drama", stylePackId: null, limits: { min: 3, max: 45, modelId: KLING } });
    expect(quiet(scenes)).toContain("Scene 1 (6 seconds in all, room for about 2 angles)");
    expect(quiet([{ text: "Mara folds the coat.", durationSec: 3, cut: null, endState: null }] as never)).toContain("Scene 1 (3 seconds in all, room for one angle, or two at most)");
    expect(quiet(long)).toMatch(/\[1\] \((?:4|5)\.\d s to say: starts in one angle and runs on over the next one\) MARA:/);
    // A film made of single views is told what its scenes hold as it always was.
    expect(scriptPlanPrompt(scenes, [], ["static"], false, { format: "talking-head", genre: "drama", stylePackId: "cel", limits: { min: 3, max: 45, modelId: KLING } })).toMatch(/Scene 1 \(at most 2 shots; 6 seconds in all, which its shots add up to\)\n  \[1\] Mara vaults the wall\.\n  \[2\] MARA: "Late\."/);
  });
  it("keeps a script's lines where its writer put them, and leaves the order of an idea to the planner", () => {
    for (const source of ["script", "text"] as const) expect(storyboardSystem(ask({ source })), source).toContain("it starts after what is written before it has been seen");
    expect(storyboardSystem(ask({ source: "idea" }))).not.toContain("it starts after what is written before it");
  });
  it("asks for one angle a clip where the model is not known to follow a list", () => {
    const said = storyboardSystem(ask({ limits: { min: 4, max: 8, durations: [4, 6, 8], modelId: OTHER } }));
    expect(said).toContain("So a shot here is one angle on one piece of the action.");
    expect(said).toContain("exactly one");
  });
  it("reaches the steps before the shots, the review and Improve", () => {
    const style = { genre: "action", stylePackId: "cel" }, limits = { min: 3, max: 45, modelId: KLING };
    expect(filmFacts(style, limits).join("\n")).toContain("Somebody is always moving.");
    // Careful's steps group a fight's beats into runs, and give nobody a shot for each of them.
    const story = { logline: "", treatment: "They fight.", tone: "", scenes: [], world: { places: [], wardrobe: [], props: [] } };
    const craft = craftFor({ ...style, modelId: KLING })!;
    expect(beatsPrompt("a duel", story, { runs: craft }, [6, 11])).toContain("Its shots are runs of action that hold several beats each, and a film of this length has room for 6 to 11 of them");
    expect(beatsPrompt("a talk", story, {}, [6, 11])).toContain("Most beats get one shot of their own, so a film of this length has room for 6 to 11 of them");
    expect(shotsContext(story, [], craft)).toContain("Beats that follow one another in one place are one run of action");
    expect(shotsContext(story, [])).toContain("A beat that needs two views is two shots");
    expect(shownRules(style, true, true, craft).join("\n")).toContain("Cut on the blow");
    const review = reviewPrompt([RUN], [], { words: null, motion: 200 }, { craft, keepWords: true });
    expect(review).toContain("An angle where anyone stands, poses, waits or only talks");
    expect(review).not.toContain("it opens on one view and ends on another");
  });
});

const RUN: PlannedShot = { prompt: "Mara runs at the giant.", durationSec: 6, cameraPreset: null, mood: "", lighting: "", cut: "hard", references: [], cast: ["Mara", "Giant"], openState: "Mara frame-left mid-leap; the giant frame-right swinging.",
  beats: ["Mara is hurled past the giant, spinning, and drops to her knees frame-right", "The giant's fist fills the frame, still coming"],
  angles: [{ sec: 3, size: "wide", camera: "flying back with her", action: "Mara is hurled past the giant, spinning, and drops to her knees frame-right" }, { sec: 3, size: "extreme-close", camera: "shaking", action: "The giant's fist fills the frame, still coming" }] };

describe("a run of action in the free checks", () => {
  const ctx = { brief: "Mara fights a giant.", genre: "action", stylePackId: null, craft: { bigMoves: true, fast: null }, limits: { min: 3, max: 45, durations: [] }, people: [{ name: "Mara" }, { name: "Giant" }] };
  it("keeps its moves, its angles, its sides and its length", () => {
    const { shots, fixes } = directShots([RUN], ctx);
    expect(shots[0]).toMatchObject({ angles: RUN.angles, durationSec: 6 });
    expect(shots[0]!.cameraPreset ?? null).toBeNull();
    expect(fixes.filter((row) => ["stunt", "side", "facing", "portrait", "pace", "still"].includes(row.kind))).toEqual([]);
    expect(directionLints([RUN], ctx).filter((row) => ["stunt", "side", "facing", "portrait", "pace", "still"].includes(row.kind))).toEqual([]);
    expect(planLints([RUN, RUN])).toEqual([]);
  });
  it("in one view, the same words are still made smaller on a medium that warps them", () => {
    const { angles: _angles, ...view } = RUN;
    expect(directShots([view], { ...ctx, craft: null }).fixes.some((row) => row.kind === "stunt")).toBe(true);
  });
  it("is corrected by the review angle by angle, with every line kept in one", () => {
    const spoken = { ...RUN, dialogue: [{ who: "Mara", line: "Missed." }] };
    const edits = parseReview('{"edits":[{"shot":1,"angles":[{"sec":2,"size":"medium","camera":"racing beside her","action":"Mara dives under the fist"},{"sec":4,"size":"wide","camera":"swinging round","action":"She comes up behind it","says":"Missed."}]}]}', 1)!;
    const [next] = applyPlanEdits([spoken], edits, { words: null, motion: 200, keepWords: true, fit: fitPromptLength });
    expect(next!.angles!.map((row) => row.says ?? [])).toEqual([[], ["Missed."]]);
    expect(next!.beats).toEqual(["Mara dives under the fist", "She comes up behind it"]);
  });
  it("is read from a planner's reply with its actions as the shot's own", () => {
    const plan = parsePlan(JSON.stringify({ shots: [{ prompt: "x", durationSec: 6, angles: RUN.angles, cut: "hard" }] }));
    if ("error" in plan) throw new Error("unreadable");
    expect(plan.shots[0]).toMatchObject({ angles: RUN.angles, beats: RUN.beats });
  });
});
