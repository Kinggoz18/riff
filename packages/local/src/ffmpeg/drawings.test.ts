import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { resolveFfmpeg } from "./bin.js";
import { frameChanges, holdDrawings, movesOnEveryFrame } from "./drawings.js";
import { probeMedia } from "./poster.js";

const dir = mkdtempSync(join(tmpdir(), "riff-drawings-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
/** A picture that moves a little on every frame, with sound. */
function clip(name: string, extra = ""): string {
  const path = join(dir, name);
  const made = spawnSync(resolveFfmpeg(), ["-v", "error", "-y", "-f", "lavfi", "-i", `testsrc2=size=320x180:rate=24:duration=1${extra}`, "-f", "lavfi", "-i", "sine=frequency=440:duration=1", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", path], { encoding: "utf8" });
  expect(made.status, made.stderr).toBe(0);
  return path;
}

describe("a drawn clip moves in held drawings", () => {
  it("tells a clip that moves on every frame from one already animated on twos, however small the movement", () => {
    expect(movesOnEveryFrame([5, 6, 5, 7, 6, 5, 6, 5])).toBe(true);
    expect(movesOnEveryFrame([0.2, 0.25, 0.18, 0.22, 0.2, 0.24])).toBe(true);
    expect(movesOnEveryFrame([9, 0.1, 8, 0.1, 9, 0.2, 10, 0.1])).toBe(false);
    expect(movesOnEveryFrame([0, 0, 0, 0, 0, 0])).toBe(false);
    expect(movesOnEveryFrame([])).toBe(false);
  });

  it("is not fooled by a shot that waits and then bursts into action", () => {
    const wait = [0.1, 0.12, 0.11, 0.13, 0.1, 0.12, 0.11, 0.1], burst = [5, 6, 5, 7, 6, 5, 6, 5];
    expect(movesOnEveryFrame([...wait, ...burst])).toBe(true);
    // The same shot drawn on threes while it waits and on twos in the burst.
    expect(movesOnEveryFrame([0.2, 0.13, 0.7, 0.09, 0.14, 0.65, 0.17, 0.11, 0.86, 0.5, 2.4, 0.5, 2.3, 0.4, 2.2, 0.3])).toBe(false);
  });

  it("holds each picture for the style's share of the frames, and keeps the length, the rate and the sound", async () => {
    const input = clip("smooth.mp4"), output = join(dir, "held.mp4");
    const before = await probeMedia(input);
    expect(movesOnEveryFrame(await frameChanges(input))).toBe(true);
    expect(await holdDrawings(input, output, 12, before)).toBe(true);
    const after = await probeMedia(output);
    expect(after.fps).toBeCloseTo(before.fps!, 1);
    expect(Math.abs(after.durationSec! - before.durationSec!)).toBeLessThan(0.05);
    expect(after.hasAudio).toBe(true);
    const changes = await frameChanges(output);
    const busy = Math.max(...changes);
    // Twelve pictures a second at 24 frames: every other frame repeats.
    expect(changes.filter((n) => n < busy * 0.15).length / changes.length).toBeGreaterThan(0.45);
    // A clip that already holds its drawings is left as it is.
    expect(await holdDrawings(output, join(dir, "again.mp4"), 12, after)).toBe(false);
  }, 60_000);

  it("holds only the stretches it is given: the angles whose camera stands still", async () => {
    const input = clip("cut.mp4"), output = join(dir, "part.mp4"), before = await probeMedia(input);
    expect(await holdDrawings(input, output, 12, before, undefined, [[0.5, 1]])).toBe(true);
    const after = await probeMedia(output), changes = await frameChanges(output);
    expect(after.fps).toBeCloseTo(before.fps!, 1);
    expect(Math.abs(after.durationSec! - before.durationSec!)).toBeLessThan(0.05);
    const still = (rows: number[]) => rows.filter((n) => n < Math.max(...changes) * 0.15).length / rows.length;
    expect(still(changes.slice(0, 11))).toBeLessThan(0.1);
    expect(still(changes.slice(13))).toBeGreaterThan(0.4);
  }, 60_000);

  it("leaves a clip alone when it cannot be read or is already slower than the style", async () => {
    expect(await holdDrawings(join(dir, "missing.mp4"), join(dir, "x.mp4"), 12, { fps: 24, durationSec: 1 })).toBe(false);
    expect(await holdDrawings(clip("again-smooth.mp4"), join(dir, "y.mp4"), 12, { fps: 12, durationSec: 1 })).toBe(false);
    expect(await holdDrawings(clip("unknown.mp4"), join(dir, "z.mp4"), 12, { fps: null, durationSec: 1 })).toBe(false);
  }, 60_000);
});
