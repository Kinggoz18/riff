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
  it("is nobody where somebody joined the two by hand and chose the picture the first one ends on", () => {
    const joined = { ...next(), spec: { ...next().spec!, join: { kept: true } } } as Shot, ends = (over: Partial<Shot>) => ({ ...shot({ index: 0, people: ["Orlo"], prompt: "Orlo waits by the gate." }), ...over }) as Shot;
    expect(missingAtStart(joined, ends({ endImageAssetId: "ast_end" }), person)).toEqual([]);
    // A picture Riff made of that shot's own end shows its own people, and a join the plan wrote is still looked at.
    expect(missingAtStart(next(), ends({ endImageAssetId: "ast_end" }), person)).toEqual(["Mara"]);
    expect(missingAtStart(joined, ends({}), person)).toEqual(["Mara"]);
    // What was seen in the finished clip comes before the picture it was asked for.
    expect(missingAtStart(joined, { ...ends({ endImageAssetId: "ast_end", latestGenerationId: "gen_1" }), spec: { ...ends({}).spec!, endsUnclear: "gen_1" } } as Shot, person)).toEqual(["Mara", "Orlo"]);
  });
  it("is no voice heard over the shot, and no product", () => {
    expect(missingAtStart(next({ prompt: "Orlo listens at the door. MARA (from upstairs): \"Come up, Orlo.\"\nPeople in frame are limited to Mara and Orlo (at most two people)." }), before, person)).toEqual([]);
    expect(missingAtStart(next({ people: ["Orlo", "Jar"], prompt: "Orlo lifts the Jar." }), before, person)).toEqual([]);
  });
});

describe("whose face a shot that carries on can see", () => {
  const run = (rows: Array<{ sec: number; size?: string; action: string; faces?: string[] }>) => { let at = 0; return { prompt: `They fight. Motion: ${rows.map((row) => { const from = at; at += row.sec; return `[${from}-${at}s] Full shot${row.faces?.length === 0 ? ", no face seen" : ""}: ${row.action}.`; }).join(" ")}`, spec: { beats: [], camera: { motion: "static" }, durationSec: at, aspect: "16:9", userText: "", angles: rows } as never, people: ["Mara", "Orlo"] }; };
  const last = (faces?: string[]) => shot({ index: 0, ...run([{ sec: 3, action: "Mara and Orlo close", faces: ["Mara"] }, { sec: 3, action: "Mara and Orlo go down the stairs", ...(faces ? { faces } : {}) }]) });
  const next = (faces?: string[]) => shot({ index: 1, ...run([{ sec: 3, action: "Mara and Orlo roll", ...(faces ? { faces: [] } : {}) }, { sec: 3, action: "Mara gets up", ...(faces ? { faces } : {}) }]) });
  it("is only the one the shot before ends on, however much of the others is in it", () => {
    expect(missingAtStart(next(["Mara"]), last([]), person)).toEqual(["Mara"]);
    expect(missingAtStart(next(["Mara"]), last(["Mara"]), person)).toEqual([]);
    expect(missingAtStart(next([]), last([]), person)).toEqual([]);
  });
  it("is not asked where either plan does not say, nor of words written over since", () => {
    expect(missingAtStart(next(["Mara"]), last(), person)).toEqual([]); expect(missingAtStart(next(), last([]), person)).toEqual([]);
    expect(missingAtStart(next(["Mara"]), { ...last([]), prompt: last([]).prompt.replaceAll(", no face seen", "") }, person)).toEqual([]);
  });
});
