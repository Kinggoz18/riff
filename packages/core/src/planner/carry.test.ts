import { describe, expect, it } from "vitest";
import type { Shot } from "../types.js";
import { missingAtStart, peopleAtEnd } from "./carry.js";

const person = (id: string | undefined) => id !== "cast_jar";
const shot = (over: Partial<Shot> & { people?: string[]; enters?: string[] }): Shot => ({ index: 1, cut: "continue", startImageAssetId: null, prompt: "", ...over, spec: { beats: [], camera: { motion: "static" }, durationSec: 5, aspect: "16:9", userText: "", ...(over.spec as object ?? {}), subjects: (over.people ?? []).map((label) => ({ castId: `cast_${label.toLowerCase()}`, label, action: "", ...(over.enters?.includes(label) ? { enters: true } : {}) })) } }) as unknown as Shot;

/** A fight cut between angles, as its words are sent: the last view is of one of the two, though the other's voice is heard. */
const CLOSE_END = `Mara fights Orlo in the yard. Opens with: Mara at frame-left, Orlo at frame-right. Motion: [0-3s] Full shot, circling: Mara swings and Orlo ducks. [3-6s] Close-up, on his face: Orlo skids back and digs in a heel; his head snaps up. MARA (low, amused): "Again."
People in frame are limited to Mara and Orlo, each the same person in every angle.`;

describe("who is in a clip's last frame", () => {
  it("is who its last angle shows, not who is heard over it or listed under it", () => {
    expect(peopleAtEnd(shot({ people: ["Mara", "Orlo"], prompt: CLOSE_END }), person)).toEqual(["Orlo"]);
  });
  it("follows the words as they are now, where the person has changed them since the plan", () => {
    const spec = { angles: [{ sec: 6, action: "Orlo falls." }] } as never;
    expect(peopleAtEnd(shot({ people: ["Mara", "Orlo"], spec, prompt: "Motion: [0-3s] Wide: Orlo falls. [3-6s] Full shot: Mara stands over Orlo." }), person)).toEqual(["Mara", "Orlo"]);
    expect(peopleAtEnd(shot({ people: ["Mara", "Orlo"], spec, prompt: "A fight." }), person)).toEqual(["Orlo"]);
  });
  it("is everyone where the last angle names nobody, and in a clip of one view", () => {
    expect(peopleAtEnd(shot({ people: ["Mara", "Orlo"], prompt: "[0-3s] Wide: they meet. [3-6s] Close-up: his head comes up." }), person)).toEqual(["Mara", "Orlo"]);
    expect(peopleAtEnd(shot({ people: ["Mara", "Orlo"], prompt: "Mara pours the tea while Orlo reads." }), person)).toEqual(["Mara", "Orlo"]);
  });
  it("is both where the last angle says the two of them, and no third person", () => {
    const end = (words: string, people = ["Mara", "Orlo"]) => peopleAtEnd(shot({ people, prompt: `[0-3s] Wide: they meet. [3-6s] Wide: ${words}` }), person);
    expect(end("steam bursts out of Orlo and hurls the two of them apart.")).toEqual(["Mara", "Orlo"]); expect(end("Orlo and the wall slam into each other.")).toEqual(["Mara", "Orlo"]);
    expect(end("Orlo swings both hands.")).toEqual(["Orlo"]); expect(end("Orlo hurls the two of them apart.", ["Mara", "Orlo", "Tess"])).toEqual(["Orlo"]);
    expect(end("Orlo throws all of them back.", ["Mara", "Orlo", "Tess"])).toEqual(["Mara", "Orlo", "Tess"]);
  });
});

describe("who is missing from the frame a shot starts from", () => {
  const before = shot({ index: 0, people: ["Mara", "Orlo"], prompt: CLOSE_END });
  const next = (over: Parameters<typeof shot>[0] = {}) => shot({ people: ["Mara", "Orlo"], prompt: "Opens with: Mara charges from frame-left at Orlo.", ...over });
  it("is whoever the shot shows that the clip before does not end on", () => {
    expect(missingAtStart(next(), before, person)).toEqual(["Mara"]);
    // In a film of single views too: somebody the shot before never had.
    expect(missingAtStart(next(), shot({ index: 0, people: ["Orlo"], prompt: "Orlo waits by the gate." }), person)).toEqual(["Mara"]);
  });
  it("is nobody where the frames hold them all", () => {
    expect(missingAtStart(next({ people: ["Orlo"], prompt: "Orlo gets up." }), before, person)).toEqual([]);
    expect(missingAtStart(next(), shot({ index: 0, people: ["Mara", "Orlo"], prompt: "Mara pours the tea while Orlo reads." }), person)).toEqual([]);
  });
  it("is nobody for a shot that opens on a picture of its own, or has them coming in already", () => {
    expect(missingAtStart(next({ cut: "hard" }), before, person)).toEqual([]);
    expect(missingAtStart(next({ startImageAssetId: "ast_1" }), before, person)).toEqual([]);
    expect(missingAtStart(next({ enters: ["Mara"] }), before, person)).toEqual([]);
    expect(missingAtStart(next(), undefined, person)).toEqual([]);
  });
  it("is no voice heard over the shot, and no product", () => {
    expect(missingAtStart(next({ prompt: "Orlo listens at the door. MARA (from upstairs): \"Come up, Orlo.\"\nPeople in frame are limited to Mara and Orlo (at most two people)." }), before, person)).toEqual([]);
    expect(missingAtStart(next({ people: ["Orlo", "Jar"], prompt: "Orlo lifts the Jar." }), before, person)).toEqual([]);
  });
});
