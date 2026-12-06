import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { isRiffError } from "@riff/core";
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
