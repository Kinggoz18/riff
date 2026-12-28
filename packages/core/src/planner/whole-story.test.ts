import { describe, expect, it } from "vitest";
import { craftFor } from "./craft.js";
import { storyboardSystem, type StoryboardAsk } from "./storyboard.js";
import { treatmentPrompt } from "./passes.js";
import { plannerCameraIds } from "./parse.js";
import { planFieldRoom } from "./room.js";

const modelId = "kwaivgi/kling-v4.5-preview", limits = { min: 3, max: 45, durations: [], modelId };
const ask = (film: Partial<StoryboardAsk>) => storyboardSystem({ source: "idea", cameras: plannerCameraIds(), fields: planFieldRoom(null), limits, ...film } as StoryboardAsk);
const STORIES = ["drama", "comedy", "thriller", "romance", "documentary", "sci-fi"], OTHERS = [{ format: "ugc-ad" }, { format: "influencer" }, { format: "explainer" }, { format: "product-demo" }, { format: "music-video" }, { genre: "commercial" }, { format: "photo-to-life" }, { format: "clip-cut" }, { format: "explainer", genre: "action" }, { format: "music-video", genre: "action" }];

describe("a story that is whole", () => {
  it("opens on what is wrong, plants what its end needs, and gives up its middle first", () => {
    for (const genre of STORIES) for (const rule of ["before anybody explains", "has been seen or heard early", "never the start or the end"]) expect(ask({ format: "short-story", genre }), `${genre}: ${rule}`).toContain(rule);
  });
  it("ends on what somebody does about its surprise, where its kind does not end another way", () => {
    for (const genre of ["drama", "thriller", "romance", "sci-fi"]) expect(ask({ format: "short-story", genre }), genre).toContain("the end is what somebody does because of it");
    // A comedy ends on its biggest joke, and real work on what came of it.
    for (const genre of ["comedy", "documentary"]) expect(ask({ format: "short-story", genre }), genre).not.toContain("the end is what somebody does because of it");
  });
  it("is asked of nobody else's words, and of no ad, vlog, explainer, demo or song", () => {
    for (const source of ["script", "text"] as const) expect(ask({ source, genre: "drama" }), source).not.toContain("before anybody explains");
    for (const film of OTHERS) expect(ask(film), JSON.stringify(film)).not.toMatch(/before anybody explains|the story hangs on|a choice one of them has to make/);
  });
  it("is told to the step that writes it before there are any shots", () => {
    expect(treatmentPrompt("Two brothers lose a boat.", { runs: craftFor({ genre: "drama", modelId, longestSec: 45 }) })).toContain("has been seen or heard early");
    expect(treatmentPrompt("Two brothers lose a boat.", { runs: craftFor({ format: "ugc-ad", modelId, longestSec: 45 }) })).toBe(treatmentPrompt("Two brothers lose a boat."));
    expect(treatmentPrompt("Two brothers lose a boat.")).not.toContain("has been seen or heard early");
  });
  it("gives a fight something plain to be about, and somebody a choice in it", () => {
    expect(ask({ genre: "action" })).toContain("a choice one of them has to make");
    expect(ask({ source: "script", genre: "action" })).not.toContain("a choice one of them has to make");
  });
});

describe("how fast a fight is", () => {
  it("shows the two of them moving where all else hangs still, against a thing whose time is known", () => {
    for (const film of [{ genre: "action" }, { source: "script" as const, genre: "action" }]) for (const rule of ["in the same picture as the two of them", "has not landed yet", "Never the still place alone"]) expect(ask(film), rule).toContain(rule);
    expect(ask({ genre: "drama" })).not.toContain("Never the still place alone");
  });
});

describe("how a fight hangs together", () => {
  it("shows how everybody gets there, what broke the ground, what a line is answered with, and why the last blow wins", () => {
    const rules = ["is seen to come down after them", "where a blow was seen to land, and at that instant", "is answered, by a word or by what the other does next", "A blow that misses goes on", "No fight is won by one punch out of nowhere"];
    for (const film of [{ genre: "action" }, { source: "script" as const, genre: "action" }]) for (const rule of rules) expect(ask(film), rule).toContain(rule);
    for (const rule of rules) expect(ask({ genre: "drama" }), rule).not.toContain(rule);
  });
});

describe("what a story shows", () => {
  it("has a picture of its own for what somebody is shown and the story hangs on, a script's as well", () => {
    for (const source of ["idea", "script", "text"] as const) for (const genre of STORIES) expect(ask({ source, genre }), `${source} ${genre}`).toContain("a picture or a video that the story hangs on");
    // Where every clip is one view, everything has a picture of its own already.
    expect(ask({ genre: "drama", limits: { min: 3, max: 15, durations: [] } as never })).not.toContain("a picture or a video that the story hangs on");
  });
  it("looks towards the very place it goes to next", () => {
    for (const genre of STORIES) expect(ask({ source: "script", genre }), genre).toContain("that view shows the very place the next shot opens in");
  });
});
