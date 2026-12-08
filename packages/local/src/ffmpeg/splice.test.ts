import { mkdtempSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveFfmpeg } from "./bin.js";
import { probeMedia } from "./poster.js";
import { cutSpan, spliceSpan } from "./splice.js";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

// Each test runs ffmpeg several times; under a full check that can pass the default limit, so the limit is sized to the work.
describe("change only a span of a clip", () => {
  it("cuts the span out and puts an edit back at the same frames, under the clip's own sound", async () => {
    const dir = mkdtempSync(join(tmpdir(), "riff-splice-")); dirs.push(dir);
    const source = join(dir, "source.mp4");
    expect(spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", "testsrc=size=320x180:rate=24:duration=6", "-f", "lavfi", "-i", "sine=frequency=440:duration=6", "-shortest", "-pix_fmt", "yuv420p", "-c:a", "aac", source]).status).toBe(0);
    const span = join(dir, "span.mp4");
    expect(await cutSpan(source, span, 2, 4)).toBe(true);
    expect((await probeMedia(span)).durationSec).toBeCloseTo(2, 0);
    // The model gives back a red clip at another size and a shorter length.
    const edited = join(dir, "edited.mp4");
    expect(spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", "color=red:size=640x360:rate=30:duration=1.6", "-pix_fmt", "yuv420p", edited]).status).toBe(0);
    const out = join(dir, "out.mp4");
    const info = await probeMedia(source);
    expect(await spliceSpan(source, edited, out, { startSec: 2, endSec: 4 }, { width: 320, height: 180, fps: 24, durationSec: info.durationSec ?? 6, hasAudio: true })).toBe(true);
    const done = await probeMedia(out);
    expect(done.width).toBe(320);
    expect(done.height).toBe(180);
    expect(done.durationSec).toBeCloseTo(6, 0);
    expect(done.hasAudio).toBe(true);
    // A frame inside the span is the edit's red; frames outside it are the source's.
    const pixel = (t: number) => spawnSync(resolveFfmpeg(), ["-v", "error", "-ss", String(t), "-i", out, "-frames:v", "1", "-vf", "scale=1:1,format=rgb24", "-f", "rawvideo", "-"]).stdout;
    const inside = pixel(3);
    expect(inside[0]).toBeGreaterThan(180);
    expect(inside[1]).toBeLessThan(80);
    const before = pixel(1), after = pixel(5);
    expect(Math.abs(before[0]! - inside[0]!) + Math.abs(before[1]! - inside[1]!)).toBeGreaterThan(60);
    expect(Math.abs(after[0]! - inside[0]!) + Math.abs(after[1]! - inside[1]!)).toBeGreaterThan(60);
  }, 60_000);

  it("an edit at the very start or end of the clip needs no part before or after", async () => {
    const dir = mkdtempSync(join(tmpdir(), "riff-splice-")); dirs.push(dir);
    const source = join(dir, "source.mp4");
    expect(spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", "testsrc=size=320x180:rate=24:duration=4", "-pix_fmt", "yuv420p", source]).status).toBe(0);
    const edited = join(dir, "edited.mp4");
    expect(spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", "color=blue:size=320x180:rate=24:duration=2", "-pix_fmt", "yuv420p", edited]).status).toBe(0);
    const info = { width: 320, height: 180, fps: 24, durationSec: 4, hasAudio: false };
    for (const span of [{ startSec: 0, endSec: 2 }, { startSec: 2, endSec: 4 }]) {
      const out = join(dir, `out-${span.startSec}.mp4`);
      expect(await spliceSpan(source, edited, out, span, info)).toBe(true);
      expect((await probeMedia(out)).durationSec).toBeCloseTo(4, 0);
    }
  }, 60_000);
  it("a lip-synced part keeps its voice, with the clip's own sound around it, or silence where the clip has none", async () => {
    const dir = mkdtempSync(join(tmpdir(), "riff-splice-")); dirs.push(dir);
    const ff = (...args: string[]) => expect(spawnSync(resolveFfmpeg(), ["-y", ...args]).status).toBe(0);
    const source = join(dir, "source.mp4"), quiet = join(dir, "quiet.mp4"), edited = join(dir, "edited.mp4");
    ff("-f", "lavfi", "-i", "testsrc=size=320x180:rate=24:duration=6", "-f", "lavfi", "-i", "sine=frequency=300:duration=6", "-shortest", "-pix_fmt", "yuv420p", "-c:a", "aac", source);
    ff("-f", "lavfi", "-i", "testsrc=size=320x180:rate=24:duration=6", "-pix_fmt", "yuv420p", quiet);
    // The synced part's voice: a high tone, a little shorter than the part.
    ff("-f", "lavfi", "-i", "color=red:size=320x180:rate=24:duration=2", "-f", "lavfi", "-i", "sine=frequency=2000:duration=1.8", "-pix_fmt", "yuv420p", "-c:a", "aac", edited);
    // How loud the high tone is around a moment: only the voice has it.
    const high = (file: string, t: number) => Number(/mean_volume: (-?[\d.]+) dB/.exec(spawnSync(resolveFfmpeg(), ["-v", "info", "-ss", String(t), "-t", "0.4", "-i", file, "-af", "highpass=f=1500,highpass=f=1500,volumedetect", "-f", "null", "-"]).stderr.toString())?.[1] ?? "-120");
    for (const [from, hasAudio] of [[source, true], [quiet, false]] as const) {
      const out = join(dir, `out-${hasAudio}.mp4`);
      expect(await spliceSpan(from, edited, out, { startSec: 2, endSec: 4 }, { width: 320, height: 180, fps: 24, durationSec: 6, hasAudio, editedAudio: true })).toBe(true);
      const done = await probeMedia(out);
      expect(done.durationSec).toBeCloseTo(6, 0);
      expect(done.hasAudio).toBe(true);
      expect(high(out, 2.8)).toBeGreaterThan(high(out, 0.8) + 20);
      expect(high(out, 2.8)).toBeGreaterThan(high(out, 5) + 20);
    }
  }, 60_000);
});
