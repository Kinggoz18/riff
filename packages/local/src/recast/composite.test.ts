import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveFfmpeg } from "../ffmpeg/bin.js";
import { compositeKeepBackground, compositeKeepBackgroundVideo } from "./composite.js";
import { materializePeopleMask, samplePeopleMasks } from "./mask-stats.js";
import { maskPeople } from "./mask-people.js";
import { extractPercentFrames } from "../ffmpeg/stills.js";
import { probeMedia } from "../ffmpeg/poster.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function colorPng(path: string, color: string): void {
  const r = spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", `color=c=${color}:s=64x32:d=0.04`, "-frames:v", "1", path], {
    encoding: "utf8",
  });
  expect(r.status).toBe(0);
}

function splitPng(path: string): void {
  const r = spawnSync(
    resolveFfmpeg(),
    ["-y", "-f", "lavfi", "-i", "color=c=black:s=64x32:d=0.04", "-vf", "geq=lum='if(lt(X,32),0,255)':cb=128:cr=128", "-frames:v", "1", path],
    { encoding: "utf8" },
  );
  expect(r.status).toBe(0);
}

function pixelAt(path: string, x: number, y: number, dir: string): { r: number; g: number; b: number } {
  const raw = join(dir, `px-${x}-${y}.rgb`);
  const r = spawnSync(
    resolveFfmpeg(),
    ["-y", "-i", path, "-vf", `crop=1:1:${x}:${y}`, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", raw],
    { encoding: "utf8" },
  );
  expect(r.status).toBe(0);
  const buf = readFileSync(raw);
  return { r: buf[0] ?? 0, g: buf[1] ?? 0, b: buf[2] ?? 0 };
}

describe("recast composite", () => {
  it("moves the depth replacement with a video mask, even at a png download path", async () => {
    const dir = mkdtempSync(join(tmpdir(), "riff-comp-moving-"));
    dirs.push(dir);
    const original = join(dir, "original.mp4"), depth = join(dir, "depth.mp4"), mask = join(dir, "mask-out.png"), output = join(dir, "out.mp4");
    for (const [path, color, filters] of [[original, "red", "null"], [depth, "lime", "null"], [mask, "black", "geq=lum='if(lt(T,1),if(lt(X,32),255,0),if(gte(X,32),255,0))':cb=128:cr=128"]]) {
      const result = spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", `color=c=${color}:s=64x32:r=10:d=2`, "-vf", filters!, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-f", "mp4", path!]);
      expect(result.status).toBe(0);
    }
    const materialized = await materializePeopleMask({ downloadedPath: mask, stillPath: join(dir, "first.png"), framesDir: join(dir, "masks") });
    expect(materialized.frames.length).toBeGreaterThan(1);
    await compositeKeepBackgroundVideo({ originalPath: original, depthPath: depth, maskPath: mask, outputPath: output });
    const frames = await extractPercentFrames({ inputPath: output, outputDir: join(dir, "samples"), percents: [0.1, 0.9] });
    const early = pixelAt(frames[0]!, 8, 16, dir), late = pixelAt(frames[1]!, 8, 16, dir);
    expect(early.g).toBeGreaterThan(early.r);
    expect(late.r).toBeGreaterThan(late.g);
    expect((await probeMedia(output)).durationSec).toBeCloseTo(2, 1);
    const masks = await samplePeopleMasks({ sourcePath: original, maskPath: mask, outputDir: join(dir, "describe-masks") });
    const sources = await extractPercentFrames({ inputPath: original, outputDir: join(dir, "describe-source") });
    const hidden = join(dir, "hidden.png");
    await maskPeople(sources[2]!, masks[2]!, hidden);
    const maskedRight = pixelAt(hidden, 56, 16, dir), backgroundLeft = pixelAt(hidden, 8, 16, dir);
    expect(maskedRight.r).toBeLessThan(20);
    expect(backgroundLeft.r).toBeGreaterThan(50);
    const paddedMask = join(dir, "padded.mp4");
    expect(spawnSync(resolveFfmpeg(), ["-y", "-stream_loop", "1", "-i", mask, "-t", "2.1", paddedMask]).status).toBe(0);
    await compositeKeepBackgroundVideo({ originalPath: original, depthPath: depth, maskPath: paddedMask, outputPath: output });
    expect((await probeMedia(output)).durationSec).toBeCloseTo(2, 1);
    for (const duration of [0.5, 0.1]) {
      const shortMask = join(dir, `short-${duration}.mp4`);
      expect(spawnSync(resolveFfmpeg(), ["-y", "-i", mask, "-t", String(duration), shortMask]).status).toBe(0);
      await expect(compositeKeepBackgroundVideo({ originalPath: original, depthPath: depth, maskPath: shortMask, outputPath: output })).rejects.toThrow("does not cover");
      await expect(samplePeopleMasks({ sourcePath: original, maskPath: shortMask, outputDir: dir })).rejects.toThrow("does not cover");
    }
  }, 30_000);
  it("keeps original background pixels", async () => {
    const dir = mkdtempSync(join(tmpdir(), "riff-comp-"));
    dirs.push(dir);
    const original = join(dir, "orig.png");
    const depth = join(dir, "depth.png");
    const mask = join(dir, "mask.png");
    const out = join(dir, "out.png");
    colorPng(original, "0xCC0000");
    colorPng(depth, "0x00CC00");
    splitPng(mask);
    expect(await samplePeopleMasks({ sourcePath: original, maskPath: mask, outputDir: join(dir, "still-masks") })).toEqual([mask, mask, mask]);
    await compositeKeepBackground({ originalPath: original, depthPath: depth, maskPath: mask, outputPath: out });
    const left = pixelAt(out, 8, 16, dir);
    const right = pixelAt(out, 56, 16, dir);
    expect(left.r).toBeGreaterThan(left.g);
    expect(right.g).toBeGreaterThan(right.r);
  }, 20_000);
});
