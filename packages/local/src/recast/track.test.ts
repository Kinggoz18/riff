import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveFfmpeg } from "../ffmpeg/bin.js";
import { overlayMesh } from "./mesh.js";
import { setFaceDetectorForTests, summarizeTrack, trackPrepared } from "./track.js";

const dirs: string[] = [];
afterEach(() => {
  setFaceDetectorForTests(null);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function clip(path: string): void {
  const r = spawnSync(
    resolveFfmpeg(),
    ["-y", "-f", "lavfi", "-i", "testsrc=duration=1.2:size=64x36:rate=24", "-an", "-pix_fmt", "yuv420p", path],
    { encoding: "utf8" },
  );
  expect(r.status).toBe(0);
}

describe("face track samples", () => {
  it("reports setup instructions when the landmarker is missing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "riff-track-"));
    dirs.push(dir);
    mkdirSync(join(dir, "tmp"), { recursive: true });
    const path = join(dir, "clip.mp4");
    clip(path);
    await expect(trackPrepared({ preparedPath: path, dataDir: dir, tmp: join(dir, "tmp") })).rejects.toMatchObject({
      message: "Face tracking could not start.", hint: expect.stringContaining("Settings"),
    });
  }, 20_000);

  it("keeps off-center one-face samples and a gap time", async () => {
    expect(summarizeTrack([{ tSec: 0, faces: [{ x: 0.15, y: 0.4 }] }, { tSec: 0.5, faces: [{ x: 0.16, y: 0.41 }] }])).toEqual({
      faceCount: 1,
      lostAtSec: null,
    });
    expect(
      summarizeTrack([
        { tSec: 0, faces: [{ x: 0.2, y: 0.2 }] },
        { tSec: 0.5, faces: [] },
      ]),
    ).toEqual({ faceCount: 1, lostAtSec: 0.5 });
    expect(summarizeTrack([{ tSec: 0, faces: [{ x: 0.2, y: 0.2 }, { x: 0.8, y: 0.2 }] }])).toEqual({
      faceCount: 2,
      lostAtSec: null,
    });
    expect(
      summarizeTrack([
        { tSec: 0, faces: [{ x: 0.2, y: 0.2 }, { x: 0.8, y: 0.2 }] },
        { tSec: 0.5, faces: [{ x: 0.21, y: 0.2 }, { x: 0.79, y: 0.21 }] },
      ]),
    ).toEqual({ faceCount: 2, lostAtSec: null });
  });

  it("uses injected hits on each extracted frame", async () => {
    const dir = mkdtempSync(join(tmpdir(), "riff-track-"));
    dirs.push(dir);
    mkdirSync(join(dir, "tmp"), { recursive: true });
    const path = join(dir, "clip.mp4");
    clip(path);
    setFaceDetectorForTests(async () => [{ x: 0.18, y: 0.42 }]);
    const got = await trackPrepared({ preparedPath: path, dataDir: dir, tmp: join(dir, "tmp") });
    expect(got.faceCount).toBe(1);
    expect(got.lostAtSec).toBeNull();
    expect(got.samples[0]?.faces[0]?.x).toBeLessThan(0.3);
  }, 20_000);

  it("writes a mesh clip from landmark samples", async () => {
    const dir = mkdtempSync(join(tmpdir(), "riff-mesh-"));
    dirs.push(dir);
    mkdirSync(join(dir, "tmp"), { recursive: true });
    const src = join(dir, "clip.mp4");
    clip(src);
    const out = join(dir, "mesh.mp4");
    await overlayMesh({
      videoPath: src,
      samples: [
        { tSec: 0, faces: [{ x: 0.2, y: 0.3 }] },
        { tSec: 0.5, faces: [{ x: 0.21, y: 0.31 }] },
      ],
      outputPath: out,
      tmp: join(dir, "tmp"),
    });
    const probe = spawnSync(resolveFfmpeg(), ["-i", out, "-f", "null", "-"], { encoding: "utf8" });
    expect(probe.status).toBe(0);
  }, 20_000);

  it("tracks every prepared frame at 24 fps and preserves a late lost-face timestamp", async () => {
    const dir = mkdtempSync(join(tmpdir(), "riff-track-rate-"));
    dirs.push(dir);
    mkdirSync(join(dir, "tmp"), { recursive: true });
    const frameDir = join(dir, "tmp", "fast-frames");
    mkdirSync(frameDir);
    writeFileSync(join(frameDir, "frame_9999.png"), "stale frame from an interrupted run");
    const path = join(dir, "clip.mp4");
    const made = spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", "color=black:duration=2:size=64x36:rate=24", "-an", "-pix_fmt", "yuv420p", path], { encoding: "utf8" });
    expect(made.status, made.stderr).toBe(0);
    let calls = 0;
    const stamps: number[] = [];
    setFaceDetectorForTests(async (_frame, timestampMs) => {
      stamps.push(timestampMs ?? -1);
      return calls++ < 36 ? [{ x: 0.18, y: 0.42 }] : [];
    });
    const got = await trackPrepared({ preparedPath: path, dataDir: dir, tmp: join(dir, "tmp") });
    expect(calls).toBe(48);
    expect(stamps[0]).toBe(0);
    expect(stamps[1]).toBeCloseTo(1000 / 24, 5);
    expect(stamps.at(-1)).toBeCloseTo((47 * 1000) / 24, 5);
    expect(readdirSync(frameDir)).toHaveLength(48);
    expect(got.samples).toHaveLength(48);
    expect(got.samples.at(-1)?.tSec).toBe(47 / 24);
    expect(got.lostAtSec).toBe(36 / 24);
    expect(got.faceCount).toBe(1);
    expect(JSON.parse(readFileSync(got.landmarksPath, "utf8"))).toMatchObject({ fps: 24, frames: 48, lostAtSec: 36 / 24 });
  }, 20_000);
});
