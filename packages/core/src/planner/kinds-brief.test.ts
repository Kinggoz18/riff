import { describe, expect, it } from "vitest";
import { SHOT_TYPES } from "../harness/spec.js";
import { craftFor } from "./craft.js";
import { directionLints, directShots } from "./direct.js";
import { filmLength } from "./film-length.js";
import { GENRES, genreLine, READ_GENRES, SHOT_ITS_WAY, type GenreCraft } from "./genres.js";
import type { PlannedShot } from "./parse.js";
import { beatsPrompt, reviewPrompt } from "./passes.js";
import { planFieldRoom } from "./room.js";
import { FILM_CRAFT } from "./story-crafts.js";
import { filmFacts, momentsIn, storyboardSystem, type StoryboardAsk } from "./storyboard.js";
import { PLAN_TEMPLATES } from "./templates.js";

/** Every kind of film with a way of its own, and how a film comes to be one. */
const KINDS: Array<{ film: { format?: string; genre?: string }; craft: GenreCraft }> = [
  ...PLAN_TEMPLATES.flatMap((row) => (row.craft ? [{ film: { format: row.id }, craft: row.craft }] : [])),
  ...[...GENRES, ...READ_GENRES].flatMap((row) => (row.craft ? [{ film: { genre: row.id }, craft: row.craft }] : [])),
  { film: {}, craft: FILM_CRAFT },
];
const MODELS = { list: { min: 3, max: 45, durations: [], modelId: "kwaivgi/kling-v4.5-preview" }, whole: { min: 3, max: 15, durations: [], modelId: "fal-ai/kling-video/o3/standard/reference-to-video" }, listed: { min: 4, max: 8, durations: [4, 6, 8], modelId: "google/veo-3.1" }, one: { min: 5, max: 10, durations: [5, 10], modelId: "acme/image-to-video" } };
const ask = (over: Partial<StoryboardAsk>): StoryboardAsk => ({ source: "idea", genre: null, stylePackId: null, format: null, cameras: ["static", "push-in"], fields: planFieldRoom(null), limits: MODELS.list, ...over });
/** What a film of single views is told of a shot: each makes a still, posed picture out of a scene. */
const STILL = ["starting pose", "before anything has happened", "endState", "One simple move at most", "hardly any while someone speaks", "one speaker in each shot", "look like a mistake", "A quiet moment is one shot", "a still camera", "say how the line is delivered as a process"];
const shotIn = (said: string) => JSON.parse(`{${said.slice(said.lastIndexOf('"shots":['), said.lastIndexOf("}]") + 2)}}`).shots[0] as { durationSec: number; angles: Array<{ sec: number; size: string; says?: string }>; dialogue?: Array<{ line: string }>; prompt?: string };

it("every format, every genre and a film nobody gave either has one, known by its own name", () => {
  expect(PLAN_TEMPLATES.filter((row) => !row.craft).map((row) => row.id)).toEqual(["short-story"]);
  expect([...new Set(KINDS.map((row) => row.craft.id))].sort()).toEqual(["action", "between-clips", "chase", "comedy", "commercial", "documentary", "drama", "explainer", "film", "influencer", "music-video", "photo-story", "photo-to-life", "product-demo", "romance", "sci-fi", "sport", "thriller", "ugc-ad"]);
  // The two read from a film's own words are offered nowhere.
  expect(READ_GENRES.map((row) => row.id)).toEqual(["sport", "chase"]);
});

describe.each(KINDS)("the brief for $craft.id", ({ film, craft }) => {
  it("says what one shot of it is and how it is cut, and asks nowhere for a pose, a still camera or a last view", () => {
    for (const source of ["idea", "script", "text"] as const) for (const [model, limits] of Object.entries(MODELS)) {
      const said = storyboardSystem(ask({ ...film, source, limits }));
      expect(said, `${source} ${model}`).toContain(model === "one" ? craft.shot.alone : craft.shot.is);
      expect(said, `${source} ${model}`).toContain(source === "idea" ? craft.open.idea : craft.open.written);
      for (const old of STILL) expect(said, `${source} ${model}: ${old}`).not.toContain(old);
    }
  });
  it("shows one shot of it, at a length the model makes, with its lines said inside its angles", () => {
    for (const source of ["idea", "script", "text"] as const) for (const [model, limits] of Object.entries(MODELS)) {
      const shot = shotIn(storyboardSystem(ask({ ...film, source, limits }))), sum = shot.angles.reduce((n, row) => n + row.sec, 0);
      expect(shot.durationSec, model).toBeGreaterThanOrEqual(limits.min);
      if (limits.durations.length) expect(limits.durations, model).toContain(shot.durationSec);
      expect(Math.abs(sum - shot.durationSec), model).toBeLessThan(1);
      if (model === "one") expect(shot.angles).toHaveLength(1);
      if (model === "whole" || model === "listed") for (const row of shot.angles) expect(Number.isInteger(row.sec), model).toBe(true);
      for (const row of shot.angles) { expect(SHOT_TYPES).toContain(row.size); if (row.says) expect(shot.dialogue!.map((line) => line.line)).toContain(row.says); }
      expect(shot.dialogue?.length ?? 0).toBe(shot.angles.filter((row) => row.says).length);
    }
  });
  it("is read over for its own faults", () => {
    const held = craftFor({ ...film, modelId: MODELS.list.modelId })!;
    const said = reviewPrompt([{ prompt: "x", durationSec: 4, cameraPreset: null, mood: "", lighting: "", cut: "hard", references: [] }], [], { words: null, motion: 200 }, { craft: held, keepWords: true });
    expect(craft.review.length).toBeGreaterThan(0);
    craft.review.forEach((line, i) => expect(said).toContain(`${i + 2}. ${line}`));
    expect(said).toContain(`openState (${craft.firstFrame.short})`);
  });
  it("moves enough to be told from a still, and asks for more of itself when it does not", () => {
    expect(craft.leastTravel.run).toBeGreaterThanOrEqual(craft.leastTravel.alone);
    // A photo that only stirs measured 0.3, and a quiet scene well made 1.6. What throws bodies about, or is held in a hand, moves more than either.
    expect(craft.leastTravel.alone).toBeGreaterThanOrEqual(0.3);
    expect(craft.leastTravel.run).toBeLessThanOrEqual(craft.fast || craft.jumpCuts || craft.id === "music-video" ? 6 : 1.5);
    expect(craft.livelier).not.toMatch(/\bslow(?:er|ly)?\b|\bsteady\b/i);
    expect(craft.still).toMatch(/^(?:even )?for (?:a|an|sport)\b/);
  });
});

describe("the steps before the storyboard", () => {
  const limits = { ...MODELS.list, film: filmLength(null, "About 24 seconds.") }, scenes = { logline: "", treatment: "t", tone: "", scenes: [] } as never;
  it("share out the time of such a film as its storyboard does, and count its moments by its angles", () => {
    for (const { film, craft } of KINDS.filter((row) => row.craft.sharesTime && !row.craft.oneView)) {
      const facts = filmFacts({ ...film }, limits).join("\n");
      expect(facts, craft.id).toContain(`share it between the ${craft.noun[1]}`);
      expect(facts, craft.id).not.toMatch(/sets its shot's length|usually take/);
      // A moment is seen in an angle or two: never one moment to each angle, and never one to three of them.
      const [few, many] = momentsIn({ ...film }, limits)!;
      expect([few, many], craft.id).toEqual([expect.any(Number), expect.any(Number)]);
      expect(few, craft.id).toBeGreaterThanOrEqual(Math.floor(20 / (craft.angleSec * 2))); expect(many, craft.id).toBeLessThanOrEqual(Math.ceil(28 / craft.angleSec));
      expect(beatsPrompt("b", scenes, { runs: craftFor({ ...film, modelId: MODELS.list.modelId }) }, [few, many])).toContain(`has room for ${few} to ${many} beats`);
    }
  });
  it("are told what they always were of a film made of single views", () => {
    const facts = filmFacts({ format: "talking-head", genre: "drama" }, limits).join("\n");
    expect(facts).toContain("A spoken line sets its shot's length");
    expect(beatsPrompt("b", scenes, {}, [4, 7])).toContain("so a film of this length has room for 4 to 7 of them");
  });
  it("give a genre its say on everything but how a shot of the film's own kind is made", () => {
    const ugc = PLAN_TEMPLATES.find((row) => row.id === "ugc-ad")!.craft!;
    expect(genreLine("comedy", ugc)).toMatch(new RegExp(`^Genre: Comedy: .*${SHOT_ITS_WAY}$`));
    for (const row of GENRES) expect(genreLine(row.id, row.craft ?? null)).not.toContain(SHOT_ITS_WAY);
  });
});

describe("what the free checks leave alone in it", () => {
  const shot = (over: Partial<PlannedShot>): PlannedShot => ({ prompt: "Kemi vaults the bar.", durationSec: 4, cameraPreset: null, mood: "", lighting: "", cut: "hard", references: [], cast: ["Kemi"], beats: ["Kemi flips over the bar and falls to the mat"], angles: [{ sec: 4, size: "wide", camera: "racing beside her", action: "Kemi flips over the bar and falls to the mat" }], ...over });
  const held = (film: { format?: string; genre?: string }, modelId = "acme/image-to-video") => ({ brief: "x", ...film, stylePackId: null, craft: craftFor({ ...film, modelId }), limits: { min: 3, max: 15, durations: [] }, people: [{ name: "Kemi" }] });
  it("a flip or a fall is cut across angles where a model warps it, and never planned smaller, where such moves are the film", () => {
    for (const genre of ["action", "chase", "sport"]) {
      expect(directShots([shot({})], held({ genre })).fixes.filter((row) => row.kind === "stunt"), genre).toEqual([]);
      expect(directionLints([shot({})], held({ genre })).filter((row) => row.kind === "stunt"), genre).toEqual([]);
      expect(storyboardSystem(ask({ genre, limits: MODELS.one })), genre).toContain("Cut it: the take-off in one angle, the turn from nearer in the next, the landing in a third.");
      // A model that films one whole is told neither.
      expect(storyboardSystem(ask({ genre })), genre).not.toMatch(/plan a smaller move|the take-off in one angle/);
    }
    expect(directionLints([shot({})], held({ format: "ugc-ad" })).some((row) => row.kind === "stunt")).toBe(true);
  });
  it("a line nobody gave a manner is said the way its kind talks", () => {
    const talks = shot({ beats: ["Kemi laces a shoe"], angles: [{ sec: 4, action: "Kemi laces a shoe" }], dialogue: [{ who: "Kemi", line: "Okay so these are new." }] });
    expect(directShots([talks], held({ format: "ugc-ad" })).shots[0]!.dialogue![0]!.delivery).toBe("quick and easy, the way people tell a friend, with hardly a pause");
    expect(directShots([talks], held({ genre: "commercial" })).shots[0]!.dialogue![0]!.delivery).toBe("plain and conversational, at an easy pace");
  });
});
