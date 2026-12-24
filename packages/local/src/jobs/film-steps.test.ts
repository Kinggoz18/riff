import { describe, expect, it } from "vitest";
import { emptyWorld, type Shot } from "@riff/core";
import type { FilmRead } from "./film-read.js";
import { filmBusy, filmScenes, shotsSaid } from "./film-steps.js";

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
