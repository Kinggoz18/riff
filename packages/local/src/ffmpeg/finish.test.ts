import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { resolveFfmpeg } from "./bin.js";
import { finishEdit, finishWithGuard, guardClipFilters, judgeFinish, planFinish, type ClipFilterPlan } from "./finish.js";
import { measureClip } from "../media/metrics.js";
import { probeMedia } from "./poster.js";

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
function dir(): string { const d = mkdtempSync(join(tmpdir(), "riff-finish-")); dirs.push(d); return d; }

/** A quiet 6 s clip: a 440 Hz tone at -30 dB over a grey picture. */
function quietClip(path: string, withAudio = true) {
  const args = ["-y", "-f", "lavfi", "-i", "color=c=gray:s=128x72:d=6:r=30", ...(withAudio ? ["-f", "lavfi", "-i", "sine=frequency=440:duration=6", "-af", "volume=-30dB", "-c:a", "aac"] : []), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-shortest", path];
  const r = spawnSync(resolveFfmpeg(), args, { encoding: "utf8" });
  expect(r.status, r.stderr).toBe(0);
}

/** Integrated loudness in LUFS, read with ebur128. */
function loudness(path: string): number {
  const r = spawnSync(resolveFfmpeg(), ["-hide_banner", "-nostats", "-i", path, "-af", "ebur128=peak=true", "-f", "null", "-"], { encoding: "utf8" });
  const match = /I:\s+(-?\d+(?:\.\d+)?)\s+LUFS/.exec(r.stderr.slice(r.stderr.lastIndexOf("Summary:")));
  expect(match, r.stderr.slice(-400)).not.toBeNull();
  return Number(match![1]);
}

const sha = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
const signal = () => new AbortController().signal;

describe("planFinish", () => {
  it("builds grade, then grain, then loudness, and names a step it cannot run", () => {
    const plan = planFinish({ loudness: true, grade: true, grain: true }, { seed: 7, hasAudio: true, has: () => true });
    expect(plan.applied).toEqual(["grade", "grain", "loudness"]);
    expect(plan.videoFilters[1]).toBe("noise=alls=3:allf=t:all_seed=7");
    expect(plan.audioFilters).toEqual(["loudnorm=I=-14:TP=-1.5:LRA=11"]);
    const noGrain = planFinish({ loudness: true, grade: false, grain: true }, { seed: 1, hasAudio: true, has: (n) => n !== "noise" });
    expect(noGrain.applied).toEqual(["loudness"]);
    expect(noGrain.skipped).toEqual([{ step: "grain", reason: "this ffmpeg has no noise filter" }]);
    const silent = planFinish({ loudness: true, grade: false, grain: false }, { seed: 1, hasAudio: false, has: () => true });
    expect(silent.applied).toEqual([]);
    expect(silent.skipped[0]?.reason).toMatch(/no sound/);
  });
});

describe("finishEdit", () => {
  it("brings a quiet edit to within 1 LU of the target without changing its size or length", async () => {
    const d = dir();
    const input = join(d, "in.mp4");
    quietClip(input);
    expect(loudness(input)).toBeLessThan(-25);
    const out = join(d, "out.mp4");
    const plan = await finishEdit(input, out, { loudness: true, grade: false, grain: false }, { seed: 1, signal: signal() });
    expect(plan.applied).toEqual(["loudness"]);
    expect(Math.abs(loudness(out) - -14)).toBeLessThanOrEqual(1);
    const [a, b] = [await probeMedia(input), await probeMedia(out)];
    expect([b.width, b.height]).toEqual([a.width, a.height]);
    expect(Math.abs((b.durationSec ?? 0) - (a.durationSec ?? 0))).toBeLessThan(0.15);
  }, 60_000);

  it("is deterministic for the same grain seed and differs for another", async () => {
    const d = dir();
    const input = join(d, "in.mp4");
    quietClip(input, false);
    const run = async (name: string, seed: number) => { const out = join(d, name); await finishEdit(input, out, { loudness: false, grade: true, grain: true }, { seed, signal: signal() }); return sha(out); };
    const [a, b, c] = [await run("a.mp4", 5), await run("b.mp4", 5), await run("c.mp4", 6)];
    expect(a).toBe(b);
    expect(c).not.toBe(a);
  }, 90_000);

  it("writes nothing when no step can run", async () => {
    const d = dir();
    const input = join(d, "in.mp4");
    quietClip(input, false);
    const plan = await finishEdit(input, join(d, "out.mp4"), { loudness: true, grade: false, grain: false }, { seed: 1, signal: signal() });
    expect(plan.applied).toEqual([]);
  }, 30_000);
});

function detailed(path: string, withAudio: boolean) {
  const args = ["-y", "-f", "lavfi", "-i", "testsrc=duration=4:size=320x180:rate=24", ...(withAudio ? ["-f", "lavfi", "-i", "sine=frequency=440:duration=4", "-af", "volume=-28dB", "-c:a", "aac"] : []), "-pix_fmt", "yuv420p", "-shortest", path];
  const r = spawnSync(resolveFfmpeg(), args, { encoding: "utf8" });
  expect(r.status, r.stderr).toBe(0);
}

describe("finishWithGuard", () => {
  it("keeps a good finish and writes it", async () => {
    const d = dir();
    detailed(join(d, "in.mp4"), false);
    const out = join(d, "out.mp4");
    const result = await finishWithGuard(join(d, "in.mp4"), out, { loudness: false, grade: true, grain: true }, { seed: 3, signal: signal() });
    expect(result.rolledBack).toBe(false);
    expect(result.produced).toBe(true);
    expect(result.line).toBeNull();
    expect((await probeMedia(out)).width).toBe(320);
  }, 60_000);

  it("rolls back a picture step that softens the edit and says so", async () => {
    const d = dir();
    detailed(join(d, "in.mp4"), false);
    const out = join(d, "out.mp4");
    const result = await finishWithGuard(join(d, "in.mp4"), out, { loudness: false, grade: true, grain: false }, { seed: 3, signal: signal(), extraVideoFilters: ["boxblur=10:3"] });
    expect(result.rolledBack).toBe(true);
    expect(result.produced).toBe(false);
    expect(result.guards.find((row) => row.guard === "detail")?.ok).toBe(false);
    expect(result.line).toBe("Kept the original picture: finishing softened it.");
  }, 60_000);

  it("rolls back the picture but keeps the loudness step", async () => {
    const d = dir();
    detailed(join(d, "in.mp4"), true);
    const out = join(d, "out.mp4");
    const result = await finishWithGuard(join(d, "in.mp4"), out, { loudness: true, grade: true, grain: false }, { seed: 3, signal: signal(), extraVideoFilters: ["boxblur=10:3"] });
    expect(result.rolledBack).toBe(true);
    expect(result.produced).toBe(true);
    expect(result.plan.applied).toEqual(["loudness"]);
    const [before, after] = [await measureClip(join(d, "in.mp4")), await measureClip(out)];
    expect(after.sharpness).toBeGreaterThan(before.sharpness * 0.85);
    expect(Math.abs(loudness(out) - -14)).toBeLessThanOrEqual(1.5);
  }, 90_000);
});

describe("guardClipFilters", () => {
  it("drops the filters of a clip they would soften and keeps the others", async () => {
    const d = dir();
    detailed(join(d, "a.mp4"), false);
    detailed(join(d, "b.mp4"), false);
    const plan: ClipFilterPlan = { filters: [{ pre: ["boxblur=10:3"] }, { post: ["colorchannelmixer=rr=1.01"] }], applied: ["colourMatch"], skipped: [] };
    await guardClipFilters([join(d, "a.mp4"), join(d, "b.mp4")], plan);
    expect(plan.filters[0]).toBeUndefined();
    expect(plan.filters[1]).toBeDefined();
    expect(plan.skipped).toEqual([{ step: "clip 1", reason: "it would soften the picture" }]);
    expect(plan.applied).toEqual(["colourMatch"]);
  }, 60_000);
});

describe("judgeFinish", () => {
  const lab = { mean: { l: 50, a: 0, b: 0 }, std: { l: 10, a: 5, b: 5 } };
  const base = { sharpness: 100, flicker: 0.01, lab };
  it("passes an unchanged clip and fails each guard on its own", () => {
    expect(judgeFinish(base, base).every((row) => row.ok)).toBe(true);
    expect(judgeFinish(base, { ...base, sharpness: 70 }).find((row) => !row.ok)?.guard).toBe("detail");
    expect(judgeFinish(base, { ...base, flicker: 0.05 }).find((row) => !row.ok)?.guard).toBe("flicker");
    expect(judgeFinish(base, { ...base, lab: { ...lab, mean: { l: 50, a: 20, b: 0 } } }).find((row) => !row.ok)?.guard).toBe("colour");
    expect(judgeFinish({ ...base, flicker: 0 }, { ...base, flicker: 0.004 }).every((row) => row.ok)).toBe(true);
  });
});
