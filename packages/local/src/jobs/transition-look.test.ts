import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { blendAt, blendLook, clipStartsMs, speckle, timelineDuration, TRANSITION_KINDS, type TransitionKind } from "@riff/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resolveFfmpeg } from "../ffmpeg/bin.js";
import { stitch } from "../ffmpeg/stitch.js";

// The Editor's preview draws a transition from `blendLook`; an export draws it with ffmpeg. This holds the two together: a real
// export, pixel by pixel, against what the preview is told to draw at the same moment.
const WIDTH = 160, HEIGHT = 90, FPS = 30, CLIP_MS = 1500, MS = 800;
/** A frame as the export keeps it: its brightness, a byte a pixel, then its colour, which nothing here has any of. */
const FRAME_BYTES = WIDTH * HEIGHT * 1.5;
/** Two pictures nobody can mistake for each other: bright on the left falling to the right, and dark on the left rising. */
const first = (x: number, y: number) => 210 - x * 0.3 - y * 0.2, second = (x: number, y: number) => 30 + x * 0.3 + y * 0.2;
let dir = "";
const ffmpeg = (args: string[]) => { const run = spawnSync(resolveFfmpeg(), ["-v", "error", ...args], { timeout: 30_000, maxBuffer: 1 << 28 }); expect(run.status, run.stderr.toString()).toBe(0); return run.stdout; };
const clip = (name: string, lum: string, tone: number) => {
  const dest = path.join(dir, name);
  ffmpeg(["-y", "-f", "lavfi", "-i", `color=c=black:s=${WIDTH}x${HEIGHT}:r=${FPS}:d=${CLIP_MS / 1000},format=yuv420p,geq=lum='${lum}':cb=128:cr=128`, "-f", "lavfi", "-i", `sine=frequency=${tone}:sample_rate=48000:duration=${CLIP_MS / 1000}`, "-c:v", "libx264", "-qp", "0", "-c:a", "aac", "-shortest", dest]);
  return dest;
};
/** How loud one tone is around a moment. */
function toneAt(samples: Float32Array, tone: number, atSec: number): number {
  const rate = 48_000, size = 4800, from = Math.round(atSec * rate - size / 2);
  let re = 0, im = 0;
  for (let i = 0; i < size; i++) { const v = samples[from + i] ?? 0, a = 2 * Math.PI * tone * i / rate; re += v * Math.cos(a); im += v * Math.sin(a); }
  return Math.hypot(re, im) / size;
}

describe("a transition in the preview and in the export", () => {
  let files: string[] = [];
  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), "riff-transition-look-"));
    files = [clip("first.mp4", "210-X*0.3-Y*0.2", 440), clip("second.mp4", "30+X*0.3+Y*0.2", 880)];
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it.each(TRANSITION_KINDS.map(kind => [kind] as [TransitionKind]))("%s is the same picture and sound, at the start, in the middle and at the end", async kind => {
    const transitionIn = { kind, durationMs: MS }, out = path.join(dir, `${kind}.mp4`);
    await stitch(files, out, () => {}, new AbortController().signal, { faststart: false, padAspect: null, effects: [undefined, { transitionIn }] });
    const frames = ffmpeg(["-i", out, "-f", "rawvideo", "-pix_fmt", "yuv420p", "-"]);
    const shots = [{ trimInMs: 0, trimOutMs: null, durationMs: CLIP_MS }, { trimInMs: 0, trimOutMs: null, durationMs: CLIP_MS, transitionMs: MS, effects: { transitionIn } }];
    // The cut is as long as the two clips less the overlap.
    expect(frames.length / FRAME_BYTES).toBeCloseTo((2 * CLIP_MS - MS) / 1000 * FPS, -0.5);
    for (const share of [0, 0.25, 0.5, 0.75, 1]) {
      const frame = Math.round((CLIP_MS - MS + share * MS) / 1000 * FPS), atMs = frame / FPS * 1000;
      const blend = blendAt(null, shots[0]!, shots[1]!, Math.min(atMs, CLIP_MS))!;
      const look = blendLook(kind, blend.progress);
      let wrong = 0, seen = 0;
      for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) {
        const overY = y - look.over.down * HEIGHT, a = first(x, Math.min(HEIGHT - 1, y + look.under.up * HEIGHT)), b = second(x, overY);
        const shown = overY < 0 || x < look.over.cutLeft * WIDTH ? 0 : look.speckled ? (speckle(x, y) < blend.progress ? 1 : 0) : look.over.opacity;
        const want = a * (1 - shown) + b * shown, got = frames[frame * FRAME_BYTES + y * WIDTH + x]!;
        // Compression softens specks and hard edges, so a pixel is wrong only where it is nearer to the other clip than to the one due.
        const span = Math.abs(a - b); if (span < 40) continue;
        seen++; if (Math.abs(got - want) > (look.speckled ? span / 2 : 12)) wrong++;
      }
      expect(seen).toBeGreaterThan(5000);
      expect(wrong / seen, `${kind} at ${share}: ${wrong} of ${seen} pixels`).toBeLessThan(look.speckled ? 0.06 : 0.03);
    }
    const sound = ffmpeg(["-i", out, "-vn", "-f", "f32le", "-ar", "48000", "-ac", "1", "-"]);
    const samples = new Float32Array(sound.buffer.slice(sound.byteOffset, sound.byteOffset + sound.byteLength));
    const full = toneAt(samples, 440, 0.4);
    for (const share of [0.25, 0.5, 0.75]) {
      const at = (CLIP_MS - MS + share * MS) / 1000, { sound: level } = blendLook(kind, share);
      expect(toneAt(samples, 440, at) / full).toBeCloseTo(level.under, 1);
      expect(toneAt(samples, 880, at) / full).toBeCloseTo(level.over, 1);
    }
  }, 60_000);

  it("falls at the same time on the timeline and in a film of many clips, whichever round of the join makes it", async () => {
    // More clips than are joined at once, so some of these overlaps are made between clips and some between parts already joined.
    const kinds: Array<TransitionKind | null> = [null, "fade", "slideup", null, "fade", "wipeleft", "fade"];
    const shots = kinds.map(kind => ({ trimInMs: 0, trimOutMs: null, durationMs: CLIP_MS, ...(kind ? { transitionMs: 600, effects: { transitionIn: { kind, durationMs: 600 } } } : {}) }));
    const out = path.join(dir, "many.mp4");
    await stitch(kinds.map((_, i) => files[i % 2]!), out, () => {}, new AbortController().signal, { faststart: false, padAspect: null, effects: shots.map(shot => shot.effects) });
    const frames = ffmpeg(["-i", out, "-f", "rawvideo", "-pix_fmt", "yuv420p", "-"]), starts = clipStartsMs(shots);
    expect(Math.abs(frames.length / FRAME_BYTES - timelineDuration(shots) / 1000 * FPS)).toBeLessThanOrEqual(1);
    for (const [i, kind] of kinds.entries()) {
      if (!kind) continue;
      for (const share of [0.25, 0.75]) {
        const frame = Math.round((starts[i]! + share * 600) / 1000 * FPS), sourceMs = frame / FPS * 1000 - starts[i - 1]!;
        const look = blendLook(kind, blendAt(null, shots[i - 1]!, shots[i]!, sourceMs)!.progress);
        const [going, coming] = i % 2 ? [first, second] : [second, first];
        let off = 0;
        for (let y = 2; y < HEIGHT; y += 5) for (let x = 2; x < WIDTH; x += 5) {
          const overY = y - look.over.down * HEIGHT, shown = overY < 0 || x < look.over.cutLeft * WIDTH ? 0 : look.over.opacity;
          const want = going(x, Math.min(HEIGHT - 1, y + look.under.up * HEIGHT)) * (1 - shown) + coming(x, overY) * shown;
          off += Math.abs(frames[frame * FRAME_BYTES + y * WIDTH + x]! - want);
        }
        // A frame early or late, a fade alone would be about 6 out on average.
        expect(off / (18 * 32), `${kind} into clip ${i + 1}, ${share} of the way`).toBeLessThan(4);
      }
    }
  }, 90_000);
});
