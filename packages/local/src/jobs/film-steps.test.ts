import { describe, expect, it } from "vitest";
import { emptyWorld, parseMemory, type Shot } from "@riff/core";
import type { FilmRead } from "./film-read.js";
import { filmBusy, filmScenes, planFilmStep, shotsSaid } from "./film-steps.js";

const shot = (index: number, setting?: string): Shot => ({ id: `sht_${index + 1}`, index, prompt: "x", spec: setting ? { setting } : {} }) as unknown as Shot;
const film = (jobs: Array<Record<string, unknown>>) => ({ jobs: jobs.map((job) => ({ payload: {}, result: null, createdAt: "2027-01-01T11:00:00.000Z", ...job })) }) as unknown as Pick<FilmRead, "jobs">;

describe("a film's scenes", () => {
  it("are its writer's, with the shots made from each, where it was planned from a script", () => {
    const text = "Scene 1. The kitchen. Mara opens the oven.\nSmoke pours out.\n\nScene 2. The street. Sol runs.";
    const world = { ...emptyWorld(), script: { text, scriptSec: null, notes: {}, madeFrom: { sht_1: 0, sht_2: 0, sht_3: 1 } } };
    const scenes = filmScenes({ world }, [shot(0), shot(1), shot(2)]);
    expect(scenes.map((scene) => [scene.scene, scene.shots.map((row) => row.index + 1)])).toEqual([[1, [1, 2]], [2, [3]]]);
    expect(scenes[1]!.words).toContain("Sol runs");
  });

  it("are the shots that follow one another in one place, where it was planned from an idea", () => {
    const scenes = filmScenes({ world: emptyWorld() }, [shot(0, "Kitchen"), shot(1, "Kitchen"), shot(2, "Street"), shot(3, "Kitchen")]);
    expect(scenes.map((scene) => [scene.scene, scene.words, scene.shots.map((row) => row.index + 1)])).toEqual([[1, null, [1, 2]], [2, null, [3]], [3, null, [4]]]);
  });
});

describe("what a step may come to", () => {
  const row = (index: number, more: Partial<Shot> = {}) => ({ ...shot(index), cut: "hard", durationSec: 4, references: [], updatedAt: "", latestGenerationId: null, startImageAssetId: null, ...more }) as unknown as Shot;
  const read = (shots: Shot[], more: Record<string, unknown> = {}) => ({ shots, project: { world: emptyWorld() }, sound: { talking: "voice", endPicturesDue: [], lipSyncMissing: 0 }, routing: { problems: [] }, film: { gate: false }, jobs: [], pictureEditModel: null, ...more }) as unknown as FilmRead;
  const checks = (maxReshoots: number, autoReshoot = true) => ({ autoReshoot, maxReshoots });

  it("counts a clip made again once for each way its run can get there", () => {
    const shots = [row(0), row(1, { cut: "continue" }), row(2, { cut: "continue" }), row(3), row(4, { cut: "continue" })];
    const times = (maxReshoots: number, ask: { shotIds?: string[] } = {}) => planFilmStep(read(shots), { step: "clips", ...ask }, checks(maxReshoots)).most.map((way) => way.map((part) => [part.times, part.quotes[0]!.shotIds]));
    // With two retakes: three of the first shot, six of the one that carries on from it, ten of the next.
    expect(times(2)).toEqual([[[3, ["sht_1", "sht_4"]], [6, ["sht_2", "sht_5"]], [10, ["sht_3"]]]]);
    expect(times(1)).toEqual([[[2, ["sht_1", "sht_4"]], [3, ["sht_2", "sht_5"]], [4, ["sht_3"]]]]);
    // Nothing is made again where the person has that off, and a shot asked for without the one before it starts by itself.
    expect(planFilmStep(read(shots), { step: "clips" }, checks(2, false)).most).toEqual([]);
    expect(times(2, { shotIds: ["sht_4"] })).toEqual([[[3, ["sht_4"]]]]);
  });

  it("asks for pictures as each is made: from words, with a picture of who is in it, or as an edit", () => {
    const memory = parseMemory({ cast: [{ id: "cast_mara", name: "Mara", kind: "person", description: "60" }, { id: "cast_fox", name: "Fox", kind: "creature", description: "a red fox, a wild animal on four legs" }] });
    const asks = (shots: Shot[], world: Record<string, unknown> = {}, again = false) => { const plan = planFilmStep(read(shots, { project: { world: { ...emptyWorld(), ...world } } }), { step: "pictures", again }, checks(0)); return { again: plan.again, once: plan.quotes.map((q) => [q.count, q.imageTask ?? (q.hasReferences ? "pictures" : "words")]), most: plan.most.map((way) => way.map((part) => [part.times, part.quotes.map((q) => [q.count, q.imageTask ?? (q.hasReferences ? "pictures" : "words")])])) }; };
    const twice = (n: number) => [[[2, [[n, "words"]]]], [[2, [[n, "pictures"]]]]];
    // With nobody in the film, the first is drawn from its words and the rest are made with it. Any may be made once more.
    expect(asks([row(0), row(1), row(2)])).toEqual({ again: false, once: [[1, "words"], [2, "pictures"]], most: twice(3) });
    // Someone with no picture gets one first, on the sheet every person is drawn on; a creature's is drawn from words.
    expect(asks([row(0, { prompt: "Mara waits.", spec: { subjects: [{ castId: "cast_mara" }] } as never })], { memory }).once).toEqual([[2, "pictures"]]);
    expect(asks([row(0, { spec: { subjects: [{ castId: "cast_fox" }] } as never })], { memory }).once).toEqual([[1, "words"], [1, "pictures"]]);
    // Once more is for a shot that has its picture. Asked for before there is any, they are made as they always are.
    expect(asks([row(0), row(1)], {}, true)).toMatchObject({ again: false, once: [[1, "words"], [1, "pictures"]] });
    expect(asks([row(0, { startImageAssetId: "ast_1" }), row(1)], {}, true)).toEqual({ again: true, once: [[2, "pictures"]], most: twice(2) });
  });

  it("syncs mouths again on clips as long as HD makes them", () => {
    const line = (who: string) => ({ sound: { dialogue: [{ who, line: "Well?" }] } }) as never, made = (n: number, seconds: number) => ({ id: `job_${n}`, kind: "video", status: "succeeded", createdAt: "2027-01-01T10:00:00.000Z", finishedAt: "2027-01-01T10:00:00.000Z", payload: { quality: "draft", shotId: `sht_${n}` }, result: { generationId: `gen_${n}`, assetId: `ast_${n}`, durationSec: seconds } });
    const shots = [row(0, { latestGenerationId: "gen_1", spec: line("Mara") }), row(1, { latestGenerationId: "gen_2", spec: line("Narrator") })];
    const cut = { id: "job_cut", kind: "stitch", status: "succeeded", createdAt: "2027-01-01T10:10:00.000Z", finishedAt: "2027-01-01T10:10:00.000Z", payload: { quality: "draft", shotIds: ["sht_1", "sht_2"], clips: [{ shotId: "sht_1", assetId: "ast_1" }, { shotId: "sht_2", assetId: "ast_2" }] }, result: { assetId: "ast_cut" } };
    const synced = { id: "job_sync", kind: "edit", status: "succeeded", createdAt: "2027-01-01T10:05:00.000Z", finishedAt: "2027-01-01T10:06:00.000Z", payload: { planner: { use: "lipsync", shotId: "sht_1" } }, result: {} };
    const plan = planFilmStep(read(shots, { jobs: [cut, synced, made(1, 4), made(2, 4)] }), { step: "hd" }, checks(0));
    // How long that is, is known with the price of the HD. A narrator has no mouth to sync.
    expect(plan.lipSyncs).toEqual({ count: 1, shots: [{ id: "sht_1", seconds: null }] });
  });
});

describe("a film that is being made", () => {
  const now = Date.parse("2027-01-01T12:00:00.000Z"), ago = (ms: number) => new Date(now - ms).toISOString();
  it("still is for a moment after a picture or a clip ends, while the next one is on its way", () => {
    expect(filmBusy(film([{ kind: "video", status: "running" }]), now)).toBe(true);
    expect(filmBusy(film([{ kind: "image", status: "succeeded", finishedAt: ago(500) }]), now)).toBe(true);
    expect(filmBusy(film([{ kind: "image", status: "succeeded", finishedAt: ago(5_000) }]), now)).toBe(false);
    // Nothing follows a plan, a cut or something stopped, so the next step can be asked for at once.
    for (const [kind, status] of [["plan", "succeeded"], ["stitch", "succeeded"], ["video", "cancelled"]]) expect(filmBusy(film([{ kind, status, finishedAt: ago(500) }]), now), kind).toBe(false);
    expect(filmBusy(film([{ kind: "video", status: "succeeded", finishedAt: ago(9_000), qa: { status: "running" } }]), now)).toBe(true);
  });

  it("stays so for longer after a job that starts another, until that one is there", () => {
    const ended = { status: "succeeded", finishedAt: ago(9_000) }, run = (...shots: Array<Record<string, unknown>>) => ({ shotId: "sht_1", hdRun: { cutId: "cut", shots: [{ shotId: "sht_1" }, ...shots] } });
    const leads = [
      { kind: "video", payload: { thenShotId: "sht_2" } }, { kind: "video", payload: run({ shotId: "sht_2" }) }, { kind: "video", payload: run({ shotId: "sht_2", kept: "ast" }) },
      { kind: "image", payload: { castSheet: { castId: "c", then: "pictures" } } }, { kind: "image", payload: { placeLead: { projectId: "p" } } }, { kind: "image", result: { check: { faults: [{ id: "hands" }] } } }, { kind: "edit", payload: { planner: { use: "lipsync" } } },
    ];
    for (const job of leads) {
      expect(filmBusy(film([{ ...job, ...ended }]), now), JSON.stringify(job)).toBe(true);
      expect(filmBusy(film([{ ...job, ...ended }, { kind: "video", status: "succeeded", createdAt: ago(8_000), finishedAt: ago(4_000) }]), now), JSON.stringify(job)).toBe(false);
      expect(filmBusy(film([{ ...job, ...ended, finishedAt: ago(60_000) }]), now)).toBe(false);
    }
    // The last clip of a run for some of the shots, a picture made again and a plain clip lead to nothing.
    for (const job of [{ kind: "video", payload: run({ shotId: "sht_2", left: true }) }, { kind: "image", payload: { replaces: "ast" }, result: { check: { faults: [{ id: "hands" }] } } }, { kind: "video" }]) expect(filmBusy(film([{ ...job, ...ended }]), now), JSON.stringify(job)).toBe(false);
  });

  it("names its shots as a person would", () => {
    expect(shotsSaid([{ index: 1 }])).toBe("Shot 2"); expect(shotsSaid([{ index: 0 }, { index: 1 }])).toBe("Shots 1 and 2"); expect(shotsSaid([{ index: 0 }, { index: 2 }, { index: 3 }])).toBe("Shots 1, 3 and 4");
  });
});
