import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { resolveFfmpeg } from "../ffmpeg/bin.js";
import { panelSeam, readStill, faceDetail, flicker, labShift, labStats, measureClip, rgbToLab, sampleFrames, sharpness, type Frame } from "./metrics.js";

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const dir = () => { const d = mkdtempSync(join(tmpdir(), "riff-metrics-")); dirs.push(d); return d; };

function solid(r: number, g: number, b: number, size = 16): Frame {
  const rgb = new Uint8Array(size * size * 3);
  for (let i = 0; i < rgb.length; i += 3) { rgb[i] = r; rgb[i + 1] = g; rgb[i + 2] = b; }
  return { width: size, height: size, rgb };
}
function checker(size = 16, cell = 2): Frame {
  const rgb = new Uint8Array(size * size * 3);
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) { const v = ((x / cell) | 0) % 2 === ((y / cell) | 0) % 2 ? 235 : 20; rgb.fill(v, (y * size + x) * 3, (y * size + x) * 3 + 3); }
  return { width: size, height: size, rgb };
}
function clip(path: string, source: string, extra: string[] = []) {
  const r = spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", source, ...extra, "-pix_fmt", "yuv420p", path], { encoding: "utf8" });
  expect(r.status, r.stderr).toBe(0);
}

describe("metric maths", () => {
  it("converts known colours to Lab", () => {
    expect(rgbToLab(255, 255, 255).l).toBeCloseTo(100, 0);
    expect(rgbToLab(0, 0, 0).l).toBeCloseTo(0, 0);
    const red = rgbToLab(255, 0, 0);
    expect(red.a).toBeGreaterThan(70);
    expect(red.l).toBeCloseTo(53.2, 0);
  });

  it("measures the shift between two clips' colour", () => {
    const grey = labStats([solid(128, 128, 128)]);
    expect(labShift(grey, grey)).toBe(0);
    expect(labShift(grey, labStats([solid(160, 128, 100)]))).toBeGreaterThan(10);
  });

  it("scores a busy picture sharper than a flat one, and a face box on its own crop", () => {
    expect(sharpness(solid(120, 120, 120))).toBe(0);
    expect(sharpness(checker())).toBeGreaterThan(1000);
    const half: Frame = { width: 16, height: 16, rgb: new Uint8Array(checker().rgb) };
    for (let y = 0; y < 16; y += 1) half.rgb.fill(120, (y * 16 + 8) * 3, (y * 16 + 16) * 3);
    expect(faceDetail(half, { x: 0, y: 0, w: 0.4, h: 1 })).toBeGreaterThan(faceDetail(half, { x: 0.6, y: 0, w: 0.4, h: 1 }));
  });

  it("flags brightness flicker but not a steady clip or a smooth fade", () => {
    const steady = Array.from({ length: 8 }, () => solid(100, 100, 100));
    const fade = Array.from({ length: 8 }, (_, i) => solid(60 + i * 10, 60 + i * 10, 60 + i * 10));
    const flick = Array.from({ length: 8 }, (_, i) => (i % 2 ? solid(140, 140, 140) : solid(90, 90, 90)));
    expect(flicker(steady)).toBe(0);
    expect(flicker(fade)).toBeLessThan(0.001);
    expect(flicker(flick)).toBeGreaterThan(0.2);
  });
});

describe("measureClip", () => {
  it("is deterministic and tells a sharp clip from a blurred one", async () => {
    const d = dir();
    clip(join(d, "sharp.mp4"), "testsrc=duration=3:size=320x180:rate=24");
    clip(join(d, "soft.mp4"), "testsrc=duration=3:size=320x180:rate=24", ["-vf", "boxblur=6:2"]);
    const [a, b, soft] = [await measureClip(join(d, "sharp.mp4")), await measureClip(join(d, "sharp.mp4")), await measureClip(join(d, "soft.mp4"))];
    expect(b).toEqual(a);
    expect(soft.sharpness).toBeLessThan(a.sharpness);
    expect(a.flicker).toBeLessThan(0.05);
  }, 60_000);

  it("reads brightness flicker from a clip whose exposure pumps", async () => {
    const d = dir();
    clip(join(d, "pump.mp4"), "color=c=gray:s=160x90:d=3:r=24", ["-vf", "eq=brightness='0.18*sin(2*PI*8*t)':eval=frame"]);
    clip(join(d, "calm.mp4"), "color=c=gray:s=160x90:d=3:r=24");
    expect((await measureClip(join(d, "pump.mp4"))).flicker).toBeGreaterThan((await measureClip(join(d, "calm.mp4"))).flicker + 0.02);
  }, 60_000);

  it("returns no frames for a file with no picture", async () => {
    const d = dir();
    const r = spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", "sine=duration=1", join(d, "a.m4a")], { encoding: "utf8" });
    expect(r.status).toBe(0);
    expect(await sampleFrames(join(d, "a.m4a"))).toEqual([]);
  }, 30_000);
});

describe("a picture that came back as two panels", () => {
  /** A frame of ordinary picture (a diagonal gradient), with optional full-height columns painted one colour. */
  const picture = (paint: Array<{ from: number; to: number; value: number; rows?: number }> = []): Frame => {
    const width = 320, height = 180;
    const rgb = new Uint8Array(width * height * 3);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 3;
      rgb[at] = 60 + ((x + y) % 120); rgb[at + 1] = 80 + (x % 90); rgb[at + 2] = 40 + (y % 100);
      for (const p of paint) if (x >= p.from && x <= p.to && y < (p.rows ?? height)) { rgb[at] = p.value; rgb[at + 1] = p.value; rgb[at + 2] = p.value; }
    }
    return { width, height, rgb };
  };

  it("finds a thin white or black line down the middle", () => {
    expect(panelSeam(picture([{ from: 159, to: 161, value: 250 }]))).toBe(true);
    expect(panelSeam(picture([{ from: 120, to: 121, value: 4 }]))).toBe(true);
  });

  it("leaves one frame alone: no line, a white wall, a post that stops short, a line at the edge", () => {
    expect(panelSeam(picture())).toBe(false);
    expect(panelSeam(picture([{ from: 100, to: 220, value: 250 }]))).toBe(false);
    expect(panelSeam(picture([{ from: 159, to: 161, value: 250, rows: 120 }]))).toBe(false);
    expect(panelSeam(picture([{ from: 4, to: 6, value: 250 }]))).toBe(false);
  });

  it("reads a still picture from disk", async () => {
    const d = dir();
    const file = join(d, "split.png");
    spawnSync(resolveFfmpeg(), ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=640x360:rate=1", "-vf", "drawbox=x=318:y=0:w=5:h=360:color=white:t=fill", "-frames:v", "1", file]);
    const frame = await readStill(file);
    expect(frame?.width).toBe(320);
    expect(panelSeam(frame!)).toBe(true);
  });
});
