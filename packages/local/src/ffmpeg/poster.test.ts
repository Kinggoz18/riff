import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { resolveFfmpeg } from "./bin.js";
import { extractChainFrame } from "./chain-frame.js";
import { extractLastFrame, extractPoster, extractContinuationFrame, probeMedia } from "./poster.js";
import { readGray } from "../recast/mask-stats.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** What a PNG says its colours are: the transfer it names (13 is a picture's own, 1 a video's, 18 HDR's), or null where it names none. */
function labelled(file: string): number | null {
  const bytes = readFileSync(file);
  for (let at = 8; at < bytes.length; at += 12 + bytes.readUInt32BE(at)) {
    const kind = bytes.toString("latin1", at + 4, at + 8);
    if (kind === "sRGB") return 13;
    if (kind === "cICP") return bytes[at + 9]!;
  }
  return null;
}

describe("poster and probe", () => {
  it("a picture of a clip looks as the clip does: it says it is a picture, and an HDR clip's says it is HDR", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "riff-label-"));
    dirs.push(dir);
    const make = (name: string, primaries: string, transfer: string, matrix: string) => {
      const video = path.join(dir, `${name}.mp4`);
      const made = spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", "color=0x402010:s=64x64:r=24:d=1", "-vf", `setparams=color_primaries=${primaries}:color_trc=${transfer}:colorspace=${matrix}`, "-pix_fmt", "yuv420p", "-c:v", "libx264", "-color_primaries", primaries, "-color_trc", transfer, "-colorspace", matrix, video], { encoding: "utf8" });
      expect(made.status, made.stderr).toBe(0);
      return video;
    };
    const taken = async (name: string, video: string) => {
      const file = (kind: string) => path.join(dir, `${name}-${kind}.png`), piece = { index: 0, startSec: 0, endSec: 1, durationSec: 1, callSec: 1, overlapSec: 0, shotCut: false };
      expect(await extractPoster(video, file("poster"))).toBe(true);
      expect(await extractLastFrame(video, file("last"))).toBe(true);
      expect((await extractChainFrame(video, file("chain"), path.join(dir, name), 24)).ok).toBe(true);
      expect(await extractContinuationFrame(video, file("next"), piece, { ...piece, index: 1, startSec: 0.5 })).toBe(true);
      return ["poster", "last", "chain", "next"].map((kind) => labelled(file(kind)));
    };
    expect(await taken("clip", make("clip", "bt709", "bt709", "bt709"))).toEqual([13, 13, 13, 13]);
    expect(await taken("phone", make("phone", "bt2020", "arib-std-b67", "bt2020nc"))).toEqual([18, 18, 18, 18]);
  }, 30_000);
  it("takes the continuation at the overlap's start and carries no frame across a cut", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "riff-continuation-"));
    dirs.push(dir);
    const video = path.join(dir, "clip.mp4"), frame = path.join(dir, "anchor.png");
    expect(spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", "color=white:s=32x32:r=30:d=1.6", "-f", "lavfi", "-i", "color=black:s=32x32:r=30:d=0.4", "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0[v]", "-map", "[v]", "-c:v", "libx264", video]).status).toBe(0);
    const previous = { index: 0, startSec: 0, endSec: 2, durationSec: 2, callSec: 2, overlapSec: 0, shotCut: false };
    const next = { index: 1, startSec: 1.5, endSec: 3.5, durationSec: 2, callSec: 2, overlapSec: 0.5, shotCut: false };
    expect(await extractContinuationFrame(video, frame, previous, next)).toBe(true);
    expect((await readGray(frame)).pixels[0]).toBeGreaterThan(200);
    expect(await extractContinuationFrame(video, frame, previous, { ...next, startSec: 2, overlapSec: 0 })).toBe(true);
    expect((await readGray(frame)).pixels[0]).toBeLessThan(20);
    expect(await extractContinuationFrame(video, frame, previous, { ...next, shotCut: true })).toBe(false);
  });
  it("last frame is the final decoded frame", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "riff-last-frame-"));
    dirs.push(dir);
    // 30 frames at 30 fps, each brighter than the one before: frame N has luma 8N, so the last is 232 and 0.1 s earlier is 208.
    const video = path.join(dir, "clip.mp4"), last = path.join(dir, "last.png");
    expect(spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", "color=black:s=32x32:r=30:d=1", "-vf", "format=gray,geq=lum='N*8',format=yuv420p", "-c:v", "libx264", "-qp", "0", video]).status).toBe(0);
    expect(await extractLastFrame(video, last)).toBe(true);
    expect((await readGray(last)).pixels[0]).toBeGreaterThan(224);
    expect((await probeMedia(last)).width).toBe(32);
  }, 30_000);
  it("reads duration and writes a still", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "riff-poster-"));
    dirs.push(dir);
    const video = path.join(dir, "clip.mp4");
    const made = spawnSync(
      resolveFfmpeg(),
      ["-y", "-f", "lavfi", "-i", "testsrc=duration=2:size=64x64:rate=25", "-pix_fmt", "yuv420p", video],
      { encoding: "utf8", timeout: 20_000 },
    );
    expect(made.status, made.stderr).toBe(0);
    const probe = await probeMedia(video);
    expect(probe.durationSec).toBeGreaterThan(1);
    expect(probe.width).toBe(64);
    const poster = path.join(dir, "poster.png");
    expect(await extractPoster(video, poster)).toBe(true);
    const last = path.join(dir, "last.png");
    expect(await extractLastFrame(video, last)).toBe(true);
  }, 30_000);
});
