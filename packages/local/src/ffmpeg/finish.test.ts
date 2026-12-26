import { mkdtempSync, readdirSync, rmSync, readFileSync } from "node:fs";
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

/** One loud channel, as a trailer's sound is: a thump and a hit of noise on every beat, over a held chord. */
const beat = (k: number) => `0.9*exp(-18*mod(t,0.5))*sin(2*PI*55*t)+0.8*exp(-60*mod(t,0.25))*(2*random(${k})-1)+0.25*sin(2*PI*220*t)+0.2*sin(2*PI*${331 - 54 * k}*t)`;
/** An edit with this sound over a grey picture, encoded well enough that it is the sound asked for. */
function clipWith(path: string, sound: string, seconds: number) {
  const r = spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", `color=c=gray:s=128x72:d=${seconds}:r=30`, "-f", "lavfi", "-i", `aevalsrc='${sound}':s=48000:d=${seconds}`, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "320k", "-shortest", path], { encoding: "utf8" });
  expect(r.status, r.stderr).toBe(0);
}
/** The highest true peak in dB, read with ebur128 from the file as it was encoded. */
function truePeak(path: string): number {
  const r = spawnSync(resolveFfmpeg(), ["-hide_banner", "-nostats", "-i", path, "-vn", "-af", "ebur128=peak=true", "-f", "null", "-"], { encoding: "utf8" });
  const match = /True peak:\s+Peak:\s+(-?\d+(?:\.\d+)?)\s+dBFS/.exec(r.stderr.slice(r.stderr.lastIndexOf("Summary:")));
  expect(match, r.stderr.slice(-400)).not.toBeNull();
  return Number(match![1]);
}
/** The sound itself, one channel at 48 kHz. */
function samples(path: string): Float32Array {
  const r = spawnSync(resolveFfmpeg(), ["-v", "error", "-i", path, "-vn", "-ac", "1", "-ar", "48000", "-f", "f32le", "-"], { maxBuffer: 1 << 28 });
  expect(r.status, r.stderr.toString()).toBe(0);
  return new Float32Array(r.stdout.buffer.slice(r.stdout.byteOffset, r.stdout.byteOffset + (r.stdout.byteLength & ~3)));
}
const levelDb = (sound: Float32Array, fromSec: number, toSec: number) => { const part = sound.subarray(fromSec * 48_000, toSec * 48_000); return 10 * Math.log10(part.reduce((sum, x) => sum + x * x, 0) / part.length); };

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
    // Evened out and not held, a loud edit comes out over full scale, so the step runs whole or not at all.
    for (const gone of ["loudnorm", "alimiter", "ebur128"]) expect(planFinish({ loudness: true, grade: true, grain: false }, { seed: 1, hasAudio: true, has: (n) => n !== gone })).toMatchObject({ applied: ["grade"], audioFilters: [], skipped: [{ step: "loudness", reason: `this ffmpeg has no ${gone} filter` }] });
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

  it("leaves a loud edit's peaks under full scale once it is encoded, at the loudness asked for", async () => {
    const d = dir(), input = join(d, "in.mp4"), out = join(d, "out.mp4");
    clipWith(input, `${beat(0)}|${beat(1)}`, 8);
    expect(truePeak(input)).toBeGreaterThan(0);
    const plan = await finishEdit(input, out, { loudness: true, grade: true, grain: false }, { seed: 1, signal: signal() });
    expect(plan.applied).toEqual(["grade", "loudness"]);
    expect(truePeak(out)).toBeLessThanOrEqual(-1);
    expect(Math.abs(loudness(out) - -14)).toBeLessThanOrEqual(0.5);
    const [a, b] = [await probeMedia(input), await probeMedia(out)];
    expect([b.width, b.height, b.hasAudio]).toEqual([a.width, a.height, true]);
    expect(Math.abs((b.durationSec ?? 0) - (a.durationSec ?? 0))).toBeLessThan(0.05);
    // What it was made from beside the film goes with it.
    expect(readdirSync(d).sort()).toEqual(["in.mp4", "out.mp4"]);
  }, 60_000);

  it("leaves a quiet passage as far under a loud one as evening out does, and every sound where it was", async () => {
    const d = dir(), input = join(d, "in.mp4"), out = join(d, "out.mp4"), even = join(d, "even.wav");
    // Five seconds of a low hum, five of the loud sound, and the hum again.
    clipWith(input, `if(between(t,5,10),${beat(0)},0.02*sin(2*PI*300*t))`, 15);
    const alone = spawnSync(resolveFfmpeg(), ["-y", "-v", "error", "-i", input, "-vn", "-af", planFinish({ loudness: true, grade: false, grain: false }, { seed: 1, hasAudio: true }).audioFilters.join(","), "-ar", "48000", even], { encoding: "utf8" });
    expect(alone.status, alone.stderr).toBe(0);
    await finishEdit(input, out, { loudness: true, grade: false, grain: false }, { seed: 1, signal: signal() });
    expect(truePeak(out)).toBeLessThanOrEqual(-1);
    const [was, now] = [samples(even), samples(out)];
    const under = (sound: Float32Array, from: number, to: number) => levelDb(sound, 6, 9.5) - levelDb(sound, from, to);
    // Before the loud part, right after it, and once it is long gone.
    for (const [from, to] of [[2, 4.5], [10.1, 10.6], [12, 14.5]] as const) expect(Math.abs(under(now, from, to) - under(was, from, to)), `${from} to ${to} s`).toBeLessThan(1);
    const start = (sound: Float32Array) => sound.findIndex((x, i) => i > 4.5 * 48_000 && Math.abs(x) > 0.15) / 48;
    expect(Math.abs(start(now) - start(was))).toBeLessThan(10);
  }, 60_000);

  it("keeps a sound that starts after its picture where it was, and says how far it is", async () => {
    const d = dir(), clip = join(d, "clip.mp4"), late = join(d, "late.mp4"), out = join(d, "out.mp4"), heard: number[] = [];
    clipWith(clip, "0.3*sin(2*PI*300*t)", 3);
    const moved = spawnSync(resolveFfmpeg(), ["-y", "-v", "error", "-i", clip, "-itsoffset", "0.8", "-i", clip, "-map", "0:v", "-map", "1:a", "-c", "copy", late], { encoding: "utf8" });
    expect(moved.status, moved.stderr).toBe(0);
    await finishEdit(late, out, { loudness: true, grade: false, grain: false }, { seed: 1, signal: signal(), onProgress: (fraction) => heard.push(fraction) });
    const from = samples(out).findIndex((x) => Math.abs(x) > 0.05) / 48;
    expect(Math.abs(from - 800)).toBeLessThan(40);
    expect(heard.at(-1)).toBe(1); expect(heard.every((fraction) => fraction >= 0 && fraction <= 1)).toBe(true);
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
