import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { resolveFfmpeg } from "./bin.js";
import { flicker } from "../media/metrics.js";
import { colourMatchFilters, gainFilter, matchGains } from "./colour-match.js";
import { planClipFinish } from "./finish.js";
import { stitch } from "./stitch.js";
import { labShift, labStats, sampleFrames } from "../media/metrics.js";

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const dir = () => { const d = mkdtempSync(join(tmpdir(), "riff-colour-")); dirs.push(d); return d; };
function solid(path: string, hex: string, seconds = 1) {
  const r = spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", `color=c=${hex}:s=128x72:d=${seconds}:r=24`, "-pix_fmt", "yuv420p", path], { encoding: "utf8" });
  expect(r.status, r.stderr).toBe(0);
}

describe("matchGains", () => {
  it("moves a clip toward the reference, within limits", () => {
    const g = matchGains({ r: 118, g: 128, b: 140 }, { r: 140, g: 128, b: 116 })!;
    expect(g.r).toBeGreaterThan(1.1);
    expect(g.b).toBeLessThan(0.9);
    expect(gainFilter(g)).toMatch(/^colorchannelmixer=rr=1\.\d+:gg=1\.0000:bb=0\.\d+$/);
    expect(matchGains({ r: 120, g: 128, b: 130 }, { r: 135, g: 128, b: 118 })!.r).toBeGreaterThan(1.1);
    // A clip that would have to move a long way is a different scene, not a different grade: it is left as it is.
    expect(matchGains({ r: 50, g: 128, b: 250 }, { r: 250, g: 128, b: 50 })).toBeNull();
  });

  it("leaves a clip in another light alone, even where the most it may move would look small", () => {
    // A daylight riverbed, then a dark forest, a night and a sunset: other scenes, not the same scene graded differently.
    const day = { r: 122, g: 128, b: 130 };
    for (const other of [{ r: 38, g: 48, b: 58 }, { r: 60, g: 66, b: 84 }, { r: 120, g: 82, b: 44 }]) expect(matchGains(other, day)).toBeNull();
    expect(matchGains({ r: 112, g: 126, b: 138 }, day)).not.toBeNull();
  });

  it("leaves a dark scene in another light alone, where the two are close only because both are dark", () => {
    // A courtyard under a white moon, then the same courtyard under a red one, by a fire, and at the end white again.
    const moon = { r: 33, g: 45, b: 67 };
    for (const red of [{ r: 55, g: 30, b: 37 }, { r: 47, g: 25, b: 31 }, { r: 51, g: 26, b: 32 }, { r: 80, g: 49, b: 54 }]) expect(matchGains(red, moon)).toBeNull();
    expect(matchGains({ r: 36, g: 43, b: 64 }, moon)).not.toBeNull();
  });

  it("leaves matching, dark and missing clips alone", () => {
    expect(matchGains({ r: 100, g: 100, b: 100 }, { r: 101, g: 100, b: 100 })).toBeNull();
    expect(matchGains({ r: 2, g: 2, b: 2 }, { r: 120, g: 100, b: 90 })).toBeNull();
    expect(gainFilter(null)).toBeNull();
  });
});

describe("colour match on a real join", () => {
  it("brings two differently tinted clips closer than a plain join", async () => {
    const d = dir();
    solid(join(d, "warm.mp4"), "0x8c8074");
    solid(join(d, "cool.mp4"), "0x768090");
    const paths = [join(d, "warm.mp4"), join(d, "cool.mp4")];
    expect((await colourMatchFilters(paths, 0))[0]).toBeNull();
    const plan = await planClipFinish(paths, { colourMatch: true, deflicker: false });
    expect(plan.applied).toEqual(["colourMatch"]);
    const gap = async (name: string, withMatch: boolean) => {
      const out = join(d, name);
      await stitch(paths, out, () => {}, new AbortController().signal, { faststart: false, padAspect: null, ...(withMatch ? { clipFilters: plan.filters } : {}) });
      const frames = await sampleFrames(out, { count: 8, width: 64 });
      const half = Math.floor(frames.length / 2);
      return labShift(labStats(frames.slice(0, half)), labStats(frames.slice(half)));
    };
    const [before, after] = [await gap("plain.mp4", false), await gap("matched.mp4", true)];
    expect(before).toBeGreaterThan(6);
    expect(after).toBeLessThan(3);
  }, 90_000);

  it("leaves a clip alone whose own light changes on the way, though its average is close", async () => {
    const d = dir();
    solid(join(d, "moon.mp4"), "0x212d43"); solid(join(d, "same.mp4"), "0x283044");
    // Blue for most of it, then red: the gains its average asks for would drain the red half.
    const turns = join(d, "turns.mp4");
    const r = spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", "color=c=0x212d43:s=128x72:d=1.4:r=24", "-f", "lavfi", "-i", "color=c=0x37191f:s=128x72:d=0.6:r=24", "-filter_complex", "[0][1]concat=n=2:v=1[v]", "-map", "[v]", "-pix_fmt", "yuv420p", turns], { encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    const [first, same, turned] = await colourMatchFilters([join(d, "moon.mp4"), join(d, "same.mp4"), turns]);
    expect(first).toBeNull(); expect(same).not.toBeNull(); expect(turned).toBeNull();
    // Nothing is matched to a clip that is in two lights itself.
    expect(await colourMatchFilters([turns, join(d, "moon.mp4")])).toEqual([null, null]);
  }, 30_000);

  it("skips with a reason when there is nothing to match or the filter is missing", async () => {
    const d = dir();
    solid(join(d, "one.mp4"), "0x808080");
    expect((await planClipFinish([join(d, "one.mp4")], { colourMatch: true, deflicker: false })).skipped[0]?.reason).toMatch(/only one clip/);
    solid(join(d, "two.mp4"), "0x906040");
    const missing = await planClipFinish([join(d, "one.mp4"), join(d, "two.mp4")], { colourMatch: true, deflicker: false }, { has: () => false });
    expect(missing.applied).toEqual([]);
    expect(missing.skipped[0]?.reason).toMatch(/colorchannelmixer/);
  }, 30_000);
});

describe("deflicker on a real join", () => {
  it("smooths a clip whose exposure pumps and leaves a steady clip alone", async () => {
    const d = dir();
    const pump = join(d, "pump.mp4");
    const r = spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", "color=c=gray:s=128x72:d=3:r=24", "-vf", "eq=brightness='0.12*sin(2*PI*8*t)':eval=frame", "-pix_fmt", "yuv420p", pump], { encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    solid(join(d, "calm.mp4"), "0x808080", 3);
    const paths = [pump, join(d, "calm.mp4")];
    const plan = await planClipFinish(paths, { colourMatch: false, deflicker: true });
    expect(plan.applied).toEqual(["deflicker"]);
    expect(plan.filters[0]?.pre).toEqual(["deflicker=mode=pm:size=5"]);
    expect(plan.filters[1]).toBeUndefined();
    const measure = async (name: string, clipFilters?: typeof plan.filters) => {
      const out = join(d, name);
      await stitch(paths, out, () => {}, new AbortController().signal, { faststart: false, padAspect: null, ...(clipFilters ? { clipFilters } : {}) });
      return flicker((await sampleFrames(out, { fps: 12, seconds: 2, width: 96 })));
    };
    expect(await measure("after.mp4", plan.filters)).toBeLessThan((await measure("before.mp4")) * 0.7);
  }, 90_000);

  it("is skipped with a reason when the filter is missing", async () => {
    const d = dir();
    solid(join(d, "a.mp4"), "0x808080");
    const plan = await planClipFinish([join(d, "a.mp4")], { colourMatch: false, deflicker: true }, { has: () => false });
    expect(plan.skipped[0]?.reason).toMatch(/deflicker/);
  }, 30_000);
});
