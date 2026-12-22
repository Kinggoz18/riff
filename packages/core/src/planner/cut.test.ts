import { describe, expect, it } from "vitest";
import { filmCut, planHd, type CutJob, type CutShot } from "./cut.js";

let clock = 0;
const job = (id: string, kind: string, payload: object, result: object = {}): CutJob => ({ id, kind, status: "succeeded", createdAt: new Date(Date.UTC(2030, 0, 1) + ++clock * 1000).toISOString(), payload, result });
const made = (id: string) => ({ assetId: `file-${id}`, generationId: `gen-${id}`, artifactSha256: `sha-${id}` });
const draft = (id: string, shotId: string) => job(id, "video", { shotId, quality: "draft" }, made(id));
const hd = (id: string, shotId: string, from: string) => job(id, "video", { shotId, quality: "final", draftSha256: `sha-${from}` }, made(id));
/** An improvement as the queue keeps it, and as a list shows it: a take of its shot, with the payload of the clip it came from. */
const improved = (id: string, shotId: string, from: string) => job(id, "edit", { op: "fix", assetId: `file-${from}`, take: { sourceJobId: from, shotId, projectId: "p" } }, made(id));
const listed = (id: string, shotId: string, from: CutJob) => job(id, "video", { ...(from.payload as object), shotId, improvedFrom: { jobId: from.id, change: "x" } }, made(id));
const synced = (id: string, from: string) => job(id, "edit", { op: "lipsync", assetId: `file-${from}`, planner: { use: "lipsync", shotId: "a" } }, { assetId: `file-${id}` });
const cut = (id: string, clips: Array<[shotId: string, clip: string]>, quality = "draft") => job(id, "stitch", { projectId: "p", quality, shotIds: clips.map(([shotId]) => shotId), clips: clips.map(([shotId, clip]) => ({ shotId, assetId: `file-${clip}`, inMs: 0, outMs: null })) }, { assetId: `film-${id}` });
const film = (uses: Record<string, string | null>): CutShot[] => Object.entries(uses).map(([id, clip]) => ({ id, latestGenerationId: clip ? `gen-${clip}` : null }));

const drafts = [draft("a1", "a"), draft("b1", "b"), draft("c1", "c")];
const first = cut("cut1", [["a", "a1"], ["b", "b1"], ["c", "c1"]]);
const asDrafted = film({ a: "a1", b: "b1", c: "c1" });

describe("a joined cut beside the film as it is now", () => {
  it("is current while every shot uses the clip it holds, and says which shots have another", () => {
    expect(filmCut(asDrafted, [...drafts, first])).toMatchObject({ current: { id: "cut1" }, changed: [], finished: false });
    const again = [...drafts, first, draft("b2", "b")];
    expect(filmCut(film({ a: "a1", b: "b2", c: "c1" }), again)).toEqual({ current: null, changed: ["b"], finished: false });
    // The earlier version chosen again: the cut that holds it is the film once more, whatever was joined since.
    const second = cut("cut2", [["a", "a1"], ["b", "b2"], ["c", "c1"]]);
    expect(filmCut(film({ a: "a1", b: "b2", c: "c1" }), [...again, second]).current?.id).toBe("cut2");
    expect(filmCut(asDrafted, [...again, second]).current?.id).toBe("cut1");
  });

  it("is not the film once a shot is added, moved or taken out", () => {
    const jobs = [...drafts, first];
    expect(filmCut([...asDrafted, { id: "d", latestGenerationId: null }], jobs).current).toBeNull();
    expect(filmCut([asDrafted[1]!, asDrafted[0]!, asDrafted[2]!], jobs).current).toBeNull();
    expect(filmCut(asDrafted.slice(0, 2), jobs).current).toBeNull();
    expect(filmCut([], jobs)).toEqual({ current: null, changed: [], finished: false });
  });

  it("holds a clip whose mouths were synced to a voice, and one nobody can trace", () => {
    expect(filmCut(asDrafted, [...drafts, synced("s", "a1"), cut("cut2", [["a", "s"], ["b", "b1"], ["c", "c1"]])]).current?.id).toBe("cut2");
    expect(filmCut(asDrafted, [...drafts, cut("cut2", [["a", "brought-in"], ["b", "b1"], ["c", "c1"]])]).current?.id).toBe("cut2");
  });

  it("reads one joined before cuts kept their clips by when each clip was made", () => {
    const old = job("old", "stitch", { projectId: "p", quality: "draft", shotIds: ["a", "b", "c"] });
    expect(filmCut(asDrafted, [...drafts, old]).current?.id).toBe("old");
    expect(filmCut(film({ a: "a1", b: "b9", c: "c1" }), [...drafts, old, draft("b9", "b")])).toMatchObject({ current: null, changed: ["b"] });
  });

  it("is the finished film when every clip in it is in HD, however it was joined", () => {
    const finals = [hd("ha", "a", "a1"), hd("hb", "b", "b1"), hd("hc", "c", "c1")];
    const inHd = film({ a: "ha", b: "hb", c: "hc" });
    expect(filmCut(inHd, [...drafts, first, ...finals, cut("final", [["a", "ha"], ["b", "hb"], ["c", "hc"]], "final")])).toMatchObject({ current: { id: "final" }, finished: true });
    // The HD clips are there and their join is not: the draft cut is no longer the film, and joining them is what is next.
    expect(filmCut(inHd, [...drafts, first, ...finals])).toMatchObject({ current: null, changed: ["a", "b", "c"] });
    // An HD clip improved and joined again is still HD, as the queue keeps it and as the page lists it.
    for (const better of [improved("i", "b", "hb"), listed("i", "b", finals[1]!)]) {
      const jobs = [...drafts, first, ...finals, better, cut("rejoined", [["a", "ha"], ["b", "i"], ["c", "hc"]])];
      expect(filmCut(film({ a: "ha", b: "i", c: "hc" }), jobs)).toMatchObject({ current: { id: "rejoined" }, finished: true });
    }
  });
});

describe("what Make it HD makes", () => {
  it("every shot of the joined drafts, each from the draft in the cut, with the cut's trims", () => {
    const trimmed = { ...first, payload: { ...(first.payload as object), clips: [{ shotId: "a", assetId: "file-a1", inMs: 200, outMs: 3000 }, { shotId: "b", assetId: "file-b1", inMs: 0, outMs: null }, { shotId: "c", assetId: "file-c1", inMs: 0, outMs: null }] } };
    expect(planHd(asDrafted, [...drafts, trimmed])).toMatchObject({ cut: { id: "cut1" }, make: ["a", "b", "c"], run: [{ shotId: "a", draftJobId: "a1", inMs: 200, outMs: 3000 }, { shotId: "b", draftJobId: "b1" }, { shotId: "c", draftJobId: "c1" }] });
  });

  it("only the shot that is not in HD yet, once one shot of a finished film was made again", () => {
    const finals = [hd("ha", "a", "a1"), hd("hb", "b", "b1"), hd("hc", "c", "c1")];
    const jobs = [...drafts, first, ...finals, cut("final", [["a", "ha"], ["b", "hb"], ["c", "hc"]], "final"), draft("b2", "b"), cut("cut2", [["a", "ha"], ["b", "b2"], ["c", "hc"]])];
    const plan = planHd(film({ a: "ha", b: "b2", c: "hc" }), jobs);
    expect(plan).toMatchObject({ cut: { id: "cut2" }, make: ["b"], run: [{ shotId: "a", kept: "file-ha" }, { shotId: "b", draftJobId: "b2" }, { shotId: "c", kept: "file-hc" }] });
    expect("run" in plan && plan.run![1]).not.toHaveProperty("kept");
  });

  it("the whole film again, from its drafts, for someone who asks for that once it is in HD", () => {
    const finals = [hd("ha", "a", "a1"), hd("hb", "b", "b1"), hd("hc", "c", "c1")];
    const jobs = [...drafts, first, ...finals, cut("final", [["a", "ha"], ["b", "hb"], ["c", "hc"]], "final")];
    expect(planHd(film({ a: "ha", b: "hb", c: "hc" }), jobs)).toMatchObject({ cut: { id: "cut1" }, make: ["a", "b", "c"] });
  });

  it("nothing from a cut a shot has moved on from, saying which and what to do", () => {
    expect(planHd(asDrafted, drafts)).toEqual({ problem: { message: "Join the cut first.", hint: "Join the shots, then make it HD." } });
    expect(planHd(film({ a: "a2", b: "b1", c: "c2" }), [...drafts, first, draft("a2", "a"), draft("c2", "c")])).toEqual({ problem: { message: "Shots 1 and 3 changed since the cut was joined.", hint: "Join the cut again, then make it HD." } });
  });

  it("no HD of a clip improved as a draft: it says which shot, and how to have both", () => {
    const jobs = [...drafts, improved("i", "b", "b1"), cut("cut2", [["a", "a1"], ["b", "i"], ["c", "c1"]])];
    expect(planHd(film({ a: "a1", b: "i", c: "c1" }), jobs)).toEqual({ problem: { message: "Shot 2 uses a clip with no draft to make HD from.", hint: "Choose its earlier version in Clip versions, make the film HD, then improve that clip." } });
  });

  it("nothing more of a film whose joined clips are all in HD", () => {
    const finals = [hd("ha", "a", "a1"), hd("hb", "b", "b1"), hd("hc", "c", "c1")];
    const jobs = [...drafts, ...finals, improved("i", "b", "hb"), cut("rejoined", [["a", "ha"], ["b", "i"], ["c", "hc"]])];
    expect(planHd(film({ a: "ha", b: "i", c: "hc" }), jobs)).toEqual({ problem: { message: "Every clip in this film is in HD already.", hint: "Download the film." } });
  });
});
