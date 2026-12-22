import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { isRiffError, longestClipSec } from "@riff/core";
import { fakeClipBytes, fakeStillBytes } from "@riff/core/testing";
import { resolveFfmpeg } from "./bin.js";
import { probeMedia } from "./poster.js";
import { assertImageOutput, assertVideoOutput } from "./validate.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("output validation", () => {
  it("accepts the recorded fake clip and still", async () => {
    const dir = mkdtempSync(join(tmpdir(), "riff-validate-"));
    dirs.push(dir);
    const clip = join(dir, "clip.mp4");
    const still = join(dir, "still.png");
    writeFileSync(clip, fakeClipBytes());
    writeFileSync(still, fakeStillBytes());
    const video = await probeMedia(clip);
    const image = await probeMedia(still);
    expect(() => assertVideoOutput(video, { contentType: "video/mp4", durationSec: 4, generateAudio: false })).not.toThrow();
    expect(() => assertImageOutput(image, { contentType: "image/png" })).not.toThrow();
  });

  it("takes a clip as long as its model makes, and one that runs a frame over, never a fixed length", () => {
    const clip = (seconds: number) => ({ width: 854, height: 480, durationSec: seconds, videoDurationSec: seconds, fps: 24, hasAudio: true }) as Awaited<ReturnType<typeof probeMedia>>;
    // A model that makes 45 seconds, asked for all of them.
    expect(() => assertVideoOutput(clip(45.04), { durationSec: 45, maxDurationSec: longestClipSec(45, 45) })).not.toThrow();
    expect(() => assertVideoOutput(clip(30.04), { durationSec: 30, maxDurationSec: longestClipSec(30, 30) })).not.toThrow();
    // A model that states no longest: what was asked for is always taken, and something far longer is not.
    expect(() => assertVideoOutput(clip(60), { maxDurationSec: longestClipSec(null, 60) })).not.toThrow();
    expect(() => assertVideoOutput(clip(90), { maxDurationSec: longestClipSec(null, 5) })).toThrow();
  });

  it("rejects audio-only output", async () => {
    const dir = mkdtempSync(join(tmpdir(), "riff-validate-audio-"));
    dirs.push(dir);
    const path = join(dir, "audio-only.mp4");
    const r = spawnSync(
      resolveFfmpeg(),
      ["-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=0.5", "-c:a", "aac", "-vn", path],
      { encoding: "utf8" },
    );
    expect(r.status, r.stderr).toBe(0);
    const probe = await probeMedia(path);
    expect(() => assertVideoOutput(probe, { contentType: "audio/mp4" })).toThrow();
    expect(() => assertVideoOutput(probe, { contentType: "video/mp4" })).toThrow();
    try {
      assertVideoOutput(probe, { contentType: "video/mp4" });
      throw new Error("expected throw");
    } catch (e) {
      expect(isRiffError(e, "invalid_input")).toBe(true);
    }
    expect(() => assertImageOutput({ width: null, height: null })).toThrow();
  });
});
