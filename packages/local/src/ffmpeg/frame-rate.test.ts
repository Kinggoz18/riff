import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const tool = vi.hoisted(() => ({ standIn: "" }));
vi.mock("./bin.js", async (original) => ({ ...(await original<typeof import("./bin.js")>()), resolveFfmpeg: () => tool.standIn }));

import { probeMedia } from "./poster.js";
import { holdFrom, restoreOutside, retimeTo, spliceSpan } from "./splice.js";
import { stitch } from "./stitch.js";
import { dropFirstFrame } from "./trim.js";

/**
 * Some versions of ffmpeg forget a picture's frame rate where its clock is reset (`setpts`), and make a file that is not told
 * its rate at 25: a film of 24-frame clips came out at 30, with four frames in every 24 left out. This stands in for them
 * whatever version runs the tests, so a step that does not say its rate fails here.
 */
let dir = "", real = "";
beforeAll(async () => {
  real = (await vi.importActual<typeof import("./bin.js")>("./bin.js")).resolveFfmpeg();
  dir = mkdtempSync(join(tmpdir(), "riff-rate-"));
  tool.standIn = join(dir, "ffmpeg");
  writeFileSync(tool.standIn, `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args.some((arg) => /(^|[^a])setpts=/.test(arg)) && !args.includes("-r")) args.splice(args.length - 1, 0, "-r", "25");
const child = require("node:child_process").spawn(${JSON.stringify(real)}, args, { stdio: "inherit" });
child.on("close", (code) => process.exit(code ?? 1));
`);
  chmodSync(tool.standIn, 0o755);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const ff = (...args: string[]) => { const made = spawnSync(real, ["-v", "error", "-y", ...args], { encoding: "utf8" }); expect(made.status, made.stderr).toBe(0); };
/** A clip in which every frame differs from the one before it. */
function clip(name: string, rate: number, seconds: number): string {
  const path = join(dir, name);
  ff("-f", "lavfi", "-i", `testsrc2=size=320x180:rate=${rate}:duration=${seconds}`, "-f", "lavfi", "-i", `sine=frequency=440:duration=${seconds}`, "-pix_fmt", "yuv420p", "-c:a", "aac", path);
  return path;
}
/** A file's frame rate, how many frames it has, and how many of them only repeat the one before. */
async function played(path: string) {
  const size = 160 * 90, raw = spawnSync(real, ["-v", "error", "-i", path, "-vf", "scale=160:90,format=gray", "-fps_mode", "passthrough", "-f", "rawvideo", "-"], { maxBuffer: 1 << 28 }).stdout;
  let repeated = 0;
  for (let at = size; at + size <= raw.length; at += size) {
    let moved = 0;
    for (let i = 0; i < size; i++) moved += Math.abs(raw[at + i]! - raw[at - size + i]!);
    if (moved / size < 0.05) repeated += 1;
  }
  return { fps: (await probeMedia(path)).fps, frames: raw.length / size, repeated };
}

describe("every frame of a clip is kept, at the clip's own rate", () => {
  it("a scene that carries on drops the one frame the scene before it already shows", async () => {
    const out = join(dir, "dropped.mp4");
    await dropFirstFrame(clip("carried.mp4", 24, 2), out, 24, true);
    expect(await played(out)).toEqual({ fps: 24, frames: 47, repeated: 0 });
  }, 30_000);

  it("a film is joined with each frame shown once, at the rate it is asked for", async () => {
    for (const rate of [24, 30]) {
      const out = join(dir, `film-${rate}.mp4`);
      await stitch([clip(`one-${rate}.mp4`, rate, 1), clip(`two-${rate}.mp4`, rate, 2)], out, () => {}, new AbortController().signal, { faststart: true, padAspect: null, joins: [undefined, "continue"], cutFades: true, roomTone: 0.005, ...(rate === 30 ? {} : { fps: rate }) });
      expect(await played(out)).toEqual({ fps: rate, frames: rate * 3, repeated: 0 });
    }
  }, 60_000);

  it("a part that was changed goes back at the clip's own rate", async () => {
    const whole = clip("whole.mp4", 24, 3), part = clip("part.mp4", 24, 1), mask = join(dir, "mask.png");
    ff("-f", "lavfi", "-i", "color=white:size=320x180", "-frames:v", "1", mask);
    const size = { width: 320, height: 180, fps: 24 }, out = (name: string) => join(dir, name);
    expect(await spliceSpan(whole, part, out("spliced.mp4"), { startSec: 1, endSec: 2 }, { ...size, durationSec: 3, hasAudio: true })).toBe(true);
    expect(await played(out("spliced.mp4"))).toEqual({ fps: 24, frames: 72, repeated: 0 });
    expect(await restoreOutside(part, part, mask, out("kept.mp4"), { ...size, durationSec: 1 })).toBe(true);
    expect(await played(out("kept.mp4"))).toEqual({ fps: 24, frames: 24, repeated: 0 });
    expect(await retimeTo(clip("long.mp4", 24, 2), out("retimed.mp4"), 2, 1, 24)).toBe(true);
    expect(await played(out("retimed.mp4"))).toEqual({ fps: 24, frames: 24, repeated: 0 });
    // Held from its first second on: 24 frames that move, and the rest still.
    expect(await holdFrom(whole, out("held.mp4"), 1, { durationSec: 3, hasAudio: true, fps: 24 })).toBe(true);
    expect(await played(out("held.mp4"))).toEqual({ fps: 24, frames: 72, repeated: 48 });
  }, 60_000);
});
