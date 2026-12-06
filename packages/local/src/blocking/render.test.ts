import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { cameraPathForPreset, LATEST_LIBRARY, parseSceneSpec, type SceneSpec } from "@riff/core";
import { loadLayoutPacks } from "./packs.js";
import { probeMedia } from "../ffmpeg/poster.js";
import { layoutSize, renderFrames, renderLayoutClip } from "./render.js";

// Each test starts a software-rendered browser, which takes a few seconds on a slow machine.
vi.setConfig({ testTimeout: 60_000 });

const RED = "#ff0000";
const BLUE = "#0000ff";

const scene = (over: Partial<SceneSpec> = {}): SceneSpec => ({
  version: 1, aspect: "16:9", fps: 24, durationSec: 1,
  subjects: [
    { id: "red", label: "Red", shape: "capsule", size: [0.6, 1.8, 0.6], color: RED, keys: [{ t: 0, pos: [-2.5, 0.9, 0], yaw: 0 }, { t: 1, pos: [2.5, 0.9, 0], yaw: 0 }] },
    { id: "blue", label: "Blue", shape: "box", size: [1.4, 1, 1.4], color: BLUE, keys: [{ t: 0, pos: [0, 0.5, -3], yaw: 0 }] },
  ],
  camera: { lens: 35, ease: "linear", keys: [{ t: 0, pos: [0, 1.6, 9], target: [0, 1, 0] }] },
  cuts: [], notes: "",
  ...over,
});

type Stats = { count: number; cx: number; cy: number };
async function colourStats(png: Buffer, rgb: [number, number, number]): Promise<Stats> {
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  let count = 0; let sx = 0; let sy = 0;
  for (let i = 0; i < info.width * info.height; i += 1) {
    const r = data[i * 3]!, g = data[i * 3 + 1]!, b = data[i * 3 + 2]!;
    // Lit stand-ins are shaded, so match the hue strongly rather than the exact value.
    const hit = rgb[0] ? r > 120 && g < 70 && b < 70 : b > 120 && r < 70 && g < 70;
    if (hit) { count += 1; sx += i % info.width; sy += Math.floor(i / info.width); }
  }
  return { count, cx: count ? sx / count : -1, cy: count ? sy / count : -1 };
}
async function pixel(png: Buffer, x: number, y: number): Promise<[number, number, number]> {
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const i = (Math.min(info.height - 1, y) * info.width + Math.min(info.width - 1, x)) * 3;
  return [data[i]!, data[i + 1]!, data[i + 2]!];
}
async function frames(spec: SceneSpec, indexes: number[], shortSide = 96): Promise<Map<number, Buffer>> {
  const out = new Map<number, Buffer>();
  await renderFrames(spec, { shortSide, frames: indexes }, async (i, png) => { out.set(i, png); });
  return out;
}

describe("layout size", () => {
  it("is even, follows the aspect and the short side", () => {
    expect(layoutSize("16:9", 540)).toEqual({ width: 960, height: 540 });
    expect(layoutSize("9:16", 540)).toEqual({ width: 540, height: 960 });
    expect(layoutSize("1:1", 512)).toEqual({ width: 512, height: 512 });
    const odd = layoutSize("21:9", 101);
    expect(odd.width % 2).toBe(0);
    expect(odd.height % 2).toBe(0);
  });
});

describe("layout renderer", () => {
  let dir = "";
  beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), "riff-blocking-")); });
  afterAll(async () => { await rm(dir, { recursive: true, force: true }); });

  it("the fixtures are valid scenes", () => {
    expect(parseSceneSpec(scene()).ok).toBe(true);
  });

  it("draws the stand-ins in their colours, ground below and sky above, and they move with the keys", async () => {
    const f = await frames(scene(), [0, 23]);
    const first = f.get(0)!; const last = f.get(23)!;
    const redA = await colourStats(first, [255, 0, 0]);
    const redB = await colourStats(last, [255, 0, 0]);
    const blue = await colourStats(first, [0, 0, 255]);
    expect(redA.count).toBeGreaterThan(20);
    expect(blue.count).toBeGreaterThan(20);
    expect(redA.cx).toBeLessThan(redB.cx - 20);
    const size = layoutSize("16:9", 96);
    const top = await pixel(first, 2, 2);
    const bottom = await pixel(first, 2, size.height - 3);
    // Sky and ground are different grey tones with no stand-in colour in them.
    expect(Math.abs(top[0] - top[2])).toBeLessThan(12);
    expect(Math.abs(bottom[0] - bottom[2])).toBeLessThan(12);
    expect(top).not.toEqual(bottom);
  });

  it("a push in makes the stand-in larger on screen", async () => {
    const cam = cameraPathForPreset("push-in", { durationSec: 1, focus: [0, 1, 0], distance: 9, height: 1.6, lens: 35, seed: 1 })!;
    const f = await frames(scene({ camera: cam }), [0, 23]);
    const a = await colourStats(f.get(0)!, [0, 0, 255]);
    const b = await colourStats(f.get(23)!, [0, 0, 255]);
    expect(b.count).toBeGreaterThan(a.count * 1.4);
  });

  it("the same spec gives byte-identical frames, and a different camera gives different ones", async () => {
    const a = await frames(scene(), [5]);
    const b = await frames(scene(), [5]);
    expect(a.get(5)!.equals(b.get(5)!)).toBe(true);
    const moved = await frames(scene({ camera: { lens: 35, ease: "linear", keys: [{ t: 0, pos: [3, 1.6, 9], target: [0, 1, 0] }] } }), [5]);
    expect(moved.get(5)!.equals(a.get(5)!)).toBe(false);
  });

  it("shake moves the picture the same way every time", async () => {
    const shaken = scene({ camera: { lens: 35, ease: "linear", keys: [{ t: 0, pos: [0, 1.6, 9], target: [0, 1, 0] }], shake: { amount: 1, seed: 3 } } });
    const a = await frames(shaken, [7]);
    const b = await frames(shaken, [7]);
    expect(a.get(7)!.equals(b.get(7)!)).toBe(true);
    const still = await frames(scene(), [7]);
    expect(a.get(7)!.equals(still.get(7)!)).toBe(false);
  });

  it("renders only the frames asked for, in order, and never past the clip", async () => {
    const seen: number[] = [];
    const r = await renderFrames(scene(), { shortSide: 64, frames: [3, 1, 99] }, async (i) => { seen.push(i); });
    expect(seen).toEqual([1, 3]);
    expect(r.frameCount).toBe(24);
  });

  it("stops when cancelled", async () => {
    const ctl = new AbortController();
    let n = 0;
    await expect(renderFrames(scene(), { shortSide: 64, signal: ctl.signal }, async () => { n += 1; if (n === 2) ctl.abort(); })).rejects.toMatchObject({ code: "cancelled" });
    expect(n).toBeLessThan(24);
  });

  it("encodes a playable silent H.264 clip with the right size, rate and length, and the same bytes every time", async () => {
    const a = join(dir, "a.mp4"); const b = join(dir, "b.mp4");
    const r = await renderLayoutClip(scene({ durationSec: 1.5 }), a, { shortSide: 96 });
    await renderLayoutClip(scene({ durationSec: 1.5 }), b, { shortSide: 96 });
    expect(r).toMatchObject({ width: 170 + (170 % 2), height: 96, fps: 24, frames: 36 });
    const info = await probeMedia(a);
    expect(info.codec).toBe("h264");
    expect(info.hasAudio).toBe(false);
    expect(info.width).toBe(r.width);
    expect(info.height).toBe(96);
    expect(info.fps).toBeCloseTo(24, 1);
    expect(info.videoDurationSec ?? info.durationSec).toBeCloseTo(1.5, 1);
    const sha = async (p: string) => createHash("sha256").update(await readFile(p)).digest("hex");
    expect(await sha(a)).toBe(await sha(b));
  });
});

describe("figures and props (scene version 2)", () => {
  const figures = (over: Partial<SceneSpec> = {}): SceneSpec => ({
    version: 2, library: "builtin-1", aspect: "16:9", fps: 24, durationSec: 1,
    subjects: [
      { id: "red", label: "Red", asset: "person", shape: "capsule", size: [0.5, 1.75, 0.3], color: RED, facing: "travel", keys: [{ t: 0, pos: [-2, 0.875, 0], yaw: 0 }, { t: 1, pos: [0, 0.875, 0], yaw: 0 }], clips: [{ t: 0.5, clip: "wave" }] },
      { id: "blue", label: "Blue", asset: "car", shape: "box", size: [1.8, 1.5, 4.4], color: BLUE, keys: [{ t: 0, pos: [2.5, 0.75, -3], yaw: 90 }] },
    ],
    camera: { lens: 35, ease: "linear", keys: [{ t: 0, pos: [0, 1.6, 9], target: [0, 1, 0] }] },
    cuts: [], notes: "",
    ...over,
  });

  it("draws a walking figure and a car in their colours, the same bytes every time", async () => {
    const frames: Buffer[] = [];
    await renderFrames(figures(), { shortSide: 180, frames: [12] }, async (_i, png) => { frames.push(png); });
    const again: Buffer[] = [];
    await renderFrames(figures(), { shortSide: 180, frames: [12] }, async (_i, png) => { again.push(png); });
    expect(createHash("sha256").update(frames[0]!).digest("hex")).toBe(createHash("sha256").update(again[0]!).digest("hex"));
    const red = await colourStats(frames[0]!, [255, 0, 0]);
    const blue = await colourStats(frames[0]!, [0, 0, 255]);
    expect(red.count).toBeGreaterThan(40);
    expect(blue.count).toBeGreaterThan(red.count);
    expect(blue.cx).toBeGreaterThan(red.cx);
  });

  it("draws pack meshes and the jointed figure once the library data is loaded, the same bytes every time", async () => {
    const packs = figures({
      library: LATEST_LIBRARY.version,
      subjects: [
        { id: "red", label: "Red", asset: "person", shape: "capsule", size: [0.5, 1.75, 0.3], color: RED, keys: [{ t: 0, pos: [-1.5, 0.875, 0], yaw: 0 }], clips: [{ t: 0, clip: "wave" }] },
        { id: "blue", label: "Blue", asset: "sedan", shape: "box", size: [1.8, 1.45, 4.6], color: BLUE, keys: [{ t: 0, pos: [2.5, 0.725, -3], yaw: 90 }] },
      ],
    });
    expect(await loadLayoutPacks()).toBe(true);
    const draw = async () => { const out: Buffer[] = []; await renderFrames(packs, { shortSide: 180, frames: [12] }, async (_i, png) => { out.push(png); }); return out[0]!; };
    const a = await draw();
    expect(createHash("sha256").update(a).digest("hex")).toBe(createHash("sha256").update(await draw()).digest("hex"));
    const red = await colourStats(a, [255, 0, 0]);
    const blue = await colourStats(a, [0, 0, 255]);
    expect(red.count).toBeGreaterThan(40);
    expect(blue.count).toBeGreaterThan(red.count);
    expect(blue.cx).toBeGreaterThan(red.cx);
  });

  it("measures the frame time of a 64-figure crowd on the software renderer", async () => {
    expect(await loadLayoutPacks()).toBe(true);
    const crowd = figures({
      library: LATEST_LIBRARY.version,
      subjects: [{ id: "crowd", label: "Crowd", asset: "person", shape: "capsule", size: [0.5, 1.75, 0.3], color: RED, facing: "travel", group: { formation: "grid", count: 64, spacing: 1.2, seed: 3 }, keys: [{ t: 0, pos: [0, 0.875, 0], yaw: 0 }, { t: 1, pos: [0, 0.875, 1.5], yaw: 0 }] }],
      camera: { lens: 28, ease: "linear", keys: [{ t: 0, pos: [0, 6, 16], target: [0, 0.5, -4] }] },
    });
    const started = performance.now();
    let n = 0;
    await renderFrames(crowd, { shortSide: 540, frames: [0, 6, 12, 18] }, async () => { n += 1; });
    const perFrame = (performance.now() - started) / n;
    console.log(`[layout] 64 jointed pack figures at 540p: ${Math.round(perFrame)} ms a frame including browser start`);
    // What is checked is that the crowd draws: every frame asked for comes back. The time is logged, not asserted: it
    // depends on the machine and on what else it is doing, and a busy machine is not a broken renderer.
    expect(n).toBe(4);
    expect(Number.isFinite(perFrame) && perFrame > 0).toBe(true);
  }, 180_000);
});
