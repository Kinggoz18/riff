import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { resolveFfmpeg, resolveFfprobe } from "./bin.js";
import { probeMedia } from "./poster.js";
import { dropFirstFrame, trimClip } from "./trim.js";
import { joinFades, nearlyFills, stitch } from "./stitch.js";
import { measureJoin } from "./join-check.js";
import { readGray } from "../recast/mask-stats.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeClip(dir: string, name: string, opts: { duration: number; size: string; audio: boolean; fps?: number; rate?: number; channels?: number }): string {
  const dest = path.join(dir, name);
  const args = ["-y", "-f", "lavfi", "-i", `testsrc=duration=${opts.duration}:size=${opts.size}:rate=${opts.fps ?? 25}`];
  if (opts.audio) args.push("-f", "lavfi", "-i", `sine=frequency=440:duration=${opts.duration}:sample_rate=${opts.rate ?? 44100}`, "-ac", String(opts.channels ?? 1));
  args.push("-pix_fmt", "yuv420p", "-shortest", dest);
  const made = spawnSync(resolveFfmpeg(), args, { encoding: "utf8", timeout: 20_000 });
  expect(made.status, made.stderr).toBe(0);
  return dest;
}

describe("stitch", () => {
  it("stitch sums durations within 0.3s", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "riff-stitch-"));
    dirs.push(dir);
    const a = makeClip(dir, "a.mp4", { duration: 1, size: "64x64", audio: true });
    const b = makeClip(dir, "b.mp4", { duration: 1, size: "64x64", audio: true });
    const out = path.join(dir, "out.mp4");
    await stitch([a, b], out, () => undefined, new AbortController().signal, { faststart: true, padAspect: null });
    const probe = await probeMedia(out);
    expect(probe.durationSec).toBeGreaterThan(1.7);
    expect(probe.durationSec).toBeLessThan(2.3);
    expect(probe.hasAudio).toBe(true);
  }, 30_000);

  it("a silent clip plus a sound clip keeps audio", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "riff-stitch-mix-"));
    dirs.push(dir);
    const silent = makeClip(dir, "silent.mp4", { duration: 1, size: "64x64", audio: false });
    const sound = makeClip(dir, "sound.mp4", { duration: 1, size: "64x64", audio: true });
    expect((await probeMedia(silent)).hasAudio).toBe(false);
    expect((await probeMedia(sound)).hasAudio).toBe(true);
    const out = path.join(dir, "mix.mp4");
    await stitch([silent, sound], out, () => undefined, new AbortController().signal, {
      faststart: true,
      padAspect: null,
      mixAudio: true,
    });
    const probe = await probeMedia(out);
    expect(probe.hasAudio).toBe(true);
    expect(probe.durationSec).toBeGreaterThan(1.7);
  }, 30_000);

  it("normalizes mixed picture clocks and audio across trimmed cuts", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "riff-stitch-clocks-")); dirs.push(dir);
    const a = makeClip(dir, "a.mp4", { duration: 2, size: "96x64", fps: 24, audio: true, rate: 44100, channels: 1 });
    const b = makeClip(dir, "b.mp4", { duration: 2, size: "64x96", fps: 60, audio: false });
    const c = makeClip(dir, "c.mp4", { duration: 2, size: "128x72", fps: 25, audio: true, rate: 32000, channels: 2 });
    const trimmed = ["ta.mp4", "tb.mp4", "tc.mp4"].map(name => path.join(dir, name));
    await trimClip(a, trimmed[0]!, 200, 900); await trimClip(b, trimmed[1]!, 400, 1200); await trimClip(c, trimmed[2]!, 500, 1200);
    const out = path.join(dir, "mixed.mp4");
    await stitch(trimmed, out, () => undefined, new AbortController().signal, { faststart: true, padAspect: null });
    const result = spawnSync(resolveFfprobe(), ["-v", "error", "-show_streams", "-show_format", "-show_frames", "-of", "json", out], { encoding: "utf8" });
    expect(result.status, result.stderr).toBe(0);
    const probe = JSON.parse(result.stdout);
    const video = probe.streams.find((row: { codec_type: string }) => row.codec_type === "video");
    const audio = probe.streams.find((row: { codec_type: string }) => row.codec_type === "audio");
    expect([video.width, video.height, video.r_frame_rate, video.time_base]).toEqual([96, 64, "30/1", "1/90000"]);
    expect([audio.sample_rate, audio.channels, audio.channel_layout]).toEqual(["48000", 2, "stereo"]);
    expect(Math.abs(Number(probe.format.duration) - 2.2)).toBeLessThan(0.1);
    expect(Math.abs(Number(video.start_time) - Number(audio.start_time))).toBeLessThan(0.025);
    expect(Math.abs(Number(video.duration) - Number(audio.duration))).toBeLessThan(0.05);
    const decoded = spawnSync(resolveFfmpeg(), ["-v", "error", "-i", out, "-vn", "-ac", "1", "-ar", "48000", "-f", "f32le", "pipe:1"], { maxBuffer: 2_000_000 });
    expect(decoded.status).toBe(0);
    const rms = (start: number, end: number) => {
      let energy = 0; let n = 0;
      for (let i = Math.floor(start * 48000); i < Math.floor(end * 48000); i++) { energy += decoded.stdout.readFloatLE(i * 4) ** 2; n++; }
      return Math.sqrt(energy / n);
    };
    expect(rms(0.2, 0.6)).toBeGreaterThan(0.04);
    expect(rms(0.8, 1.4)).toBeLessThan(0.001);
    expect(rms(1.6, 2.1)).toBeGreaterThan(0.04);
    const frames = probe.frames.filter((row: { media_type: string }) => row.media_type === "video");
    expect(new Set(frames.map((frame: { width: number; height: number }) => `${frame.width}x${frame.height}`))).toEqual(new Set(["96x64"]));
    for (let i = 1; i < frames.length; i++) expect(Number(frames[i].best_effort_timestamp_time) - Number(frames[i - 1].best_effort_timestamp_time)).toBeCloseTo(1 / 30, 4);
  }, 30_000);

  it("cancel leaves no temp dir", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "riff-stitch-cancel-"));
    dirs.push(dir);
    const a = makeClip(dir, "a.mp4", { duration: 2, size: "64x64", audio: false });
    const b = makeClip(dir, "b.mp4", { duration: 2, size: "64x64", audio: false });
    const out = path.join(dir, "out.mp4");
    const ac = new AbortController();
    const run = stitch([a, b], out, () => undefined, ac.signal, { faststart: false, padAspect: null });
    ac.abort();
    await expect(run).rejects.toMatchObject({ code: "cancelled" });
  }, 30_000);
});

it("crops or pads portrait delivery without changing the source picture ratio, audio or clock", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "riff-delivery-")); dirs.push(dir);
  const source = path.join(dir, "bars.mp4");
  // Distinct edge colors expose stretching or an unintended fit mode.
  const made = spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i",
    "color=c=green:d=1:s=160x90:r=30,drawbox=x=0:y=0:w=40:h=90:c=red:t=fill,drawbox=x=120:y=0:w=40:h=90:c=blue:t=fill",
    "-f", "lavfi", "-i", "sine=frequency=660:duration=1:sample_rate=48000", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", source], { encoding: "utf8", timeout: 20_000 });
  expect(made.status, made.stderr).toBe(0);
  const audioSamples = (file: string) => {
    const decoded = spawnSync(resolveFfmpeg(), ["-v", "error", "-i", file, "-vn", "-ac", "1", "-ar", "48000", "-f", "f32le", "pipe:1"], { maxBuffer: 2_000_000 });
    expect(decoded.status).toBe(0);
    return decoded.stdout;
  };
  const outputs = new Map<string, Buffer>();
  for (const fit of ["crop", "pad"] as const) {
    const out = path.join(dir, `${fit}.mp4`);
    await stitch([source], out, () => {}, new AbortController().signal, { faststart: true, padAspect: null, canvas: { width: 80, height: 100, fit } });
    const probe = await probeMedia(out);
    expect([probe.width, probe.height, probe.hasAudio]).toEqual([80, 100, true]);
    expect(probe.durationSec).toBeCloseTo(1, 1);
    expect(probe.videoDurationSec).toBeCloseTo(1, 1);
    const picture = spawnSync(resolveFfmpeg(), ["-v", "error", "-ss", "0.4", "-i", out, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"], { maxBuffer: 100_000 });
    expect(picture.status).toBe(0);
    const pixel = (x: number, y: number) => [...picture.stdout.subarray((y * 80 + x) * 3, (y * 80 + x) * 3 + 3)];
    expect(pixel(40, 50)[1]).toBeGreaterThan(80); // center stays green
    if (fit === "pad") {
      expect(Math.max(...pixel(40, 5))).toBeLessThan(12); // top padding
      expect(pixel(5, 50)[0]).toBeGreaterThan(180); // red edge retained
      expect(pixel(75, 50)[2]).toBeGreaterThan(180); // blue edge retained
    } else {
      expect(pixel(5, 50)[1]).toBeGreaterThan(80); // colored edges cropped away
      expect(pixel(75, 50)[1]).toBeGreaterThan(80);
      expect(pixel(40, 5)[1]).toBeGreaterThan(80); // no padding
    }
    outputs.set(fit, audioSamples(out));
  }
  const crop = outputs.get("crop")!, pad = outputs.get("pad")!;
  expect(crop.equals(pad)).toBe(true); // picture fit never enters the audio chain
  const original = audioSamples(source);
  let energy = 0, correlation = 0, sourceEnergy = 0, crossings = 0;
  const start = 9600, end = 38400;
  for (let i = start; i < end; i++) {
    const value = crop.readFloatLE(i * 4), before = crop.readFloatLE((i - 1) * 4), input = original.readFloatLE(i * 4);
    energy += value ** 2; sourceEnergy += input ** 2; correlation += value * input;
    if (before <= 0 && value > 0) crossings++;
  }
  expect(Math.sqrt(energy / (end - start))).toBeGreaterThan(0.06);
  expect(correlation / Math.sqrt(energy * sourceEnergy)).toBeGreaterThan(0.98);
  expect(crossings / ((end - start) / 48000)).toBeCloseTo(660, 0);
}, 30_000);

it("fills the frame with a clip a sliver off its shape, with no dark line down its sides", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "riff-sliver-")); dirs.push(dir);
  const plain = (name: string, size: string) => { const at = path.join(dir, name), made = spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", `color=c=white:d=0.6:s=${size}:r=30`, "-pix_fmt", "yuv420p", at], { encoding: "utf8", timeout: 20_000 }); expect(made.status, made.stderr).toBe(0); return at; };
  const out = path.join(dir, "out.mp4");
  await stitch([plain("one.mp4", "480x848"), plain("two.mp4", "464x832"), plain("wide.mp4", "848x480")], out, () => {}, new AbortController().signal, { faststart: true, padAspect: null });
  const darkest = (at: number) => { const seen = spawnSync(resolveFfmpeg(), ["-v", "error", "-ss", String(at), "-i", out, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "gray", "pipe:1"], { maxBuffer: 2_000_000 }); expect(seen.status).toBe(0); return Math.min(...Array.from({ length: 848 }, (_, y) => Math.min(seen.stdout[y * 480]!, seen.stdout[y * 480 + 479]!))); };
  expect(darkest(0.3)).toBeGreaterThan(200);
  expect(darkest(0.9)).toBeGreaterThan(200);
  // A clip of another shape altogether keeps all of its picture, between bars.
  expect(darkest(1.5)).toBeLessThan(40);
  expect(nearlyFills({ width: 1280, height: 720 }, { width: 720, height: 1280 })).toBe(false);
  expect(nearlyFills({ width: 1280, height: 720, turned: true }, { width: 720, height: 1280 })).toBe(true);
  expect(nearlyFills({ width: 1080, height: 1350 }, { width: 1080, height: 1920 })).toBe(false);
}, 30_000);

describe("continue joins", () => {
  it("continue join drops the duplicate frame", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "riff-join-")); dirs.push(dir);
    // Frame N has luma 8N, so the first frame left after the drop is frame 1.
    const clip = path.join(dir, "clip.mp4"), joined = path.join(dir, "joined.mp4"), first = path.join(dir, "first.png");
    expect(spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", "color=black:s=32x32:r=30:d=1", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=1", "-vf", "format=gray,geq=lum='N*8',format=yuv420p", "-c:v", "libx264", "-qp", "0", "-c:a", "aac", "-shortest", clip]).status).toBe(0);
    await dropFirstFrame(clip, joined, 30, true);
    const count = spawnSync(resolveFfprobe(), ["-v", "error", "-count_frames", "-select_streams", "v:0", "-show_entries", "stream=nb_read_frames", "-of", "csv=p=0", joined], { encoding: "utf8" });
    expect(Number(count.stdout.trim())).toBe(29);
    expect(spawnSync(resolveFfmpeg(), ["-y", "-i", joined, "-frames:v", "1", first]).status).toBe(0);
    const luma = (await readGray(first)).pixels[0]!;
    expect(luma).toBeGreaterThan(4);
    expect(luma).toBeLessThan(14);
    expect((await probeMedia(joined)).hasAudio).toBe(true);
  }, 30_000);

  it("a measured jump is large across a changed picture and small across a steady one", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "riff-join-check-")); dirs.push(dir);
    const make = (colour: string, name: string) => { const file = path.join(dir, name); expect(spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", `color=${colour}:s=64x36:r=30:d=0.5`, "-c:v", "libx264", "-pix_fmt", "yuv420p", file]).status).toBe(0); return file; };
    const black = make("black", "black.mp4"), grey = make("black", "black2.mp4"), white = make("white", "white.mp4");
    expect(await measureJoin(black, grey, dir, "steady")).toBeLessThan(3);
    expect(await measureJoin(black, white, dir, "jump")).toBeGreaterThan(90);
  }, 30_000);

  it("continue join with native sound crossfades", () => {
    expect(joinFades([undefined, "continue", undefined], 0, 4)).toBe(",afade=t=out:st=3.960:d=0.04");
    expect(joinFades([undefined, "continue", undefined], 1, 4)).toBe(",afade=t=in:d=0.04");
    expect(joinFades([undefined, "continue", "continue"], 1, 4)).toBe(",afade=t=in:d=0.04,afade=t=out:st=3.960:d=0.04");
    expect(joinFades([undefined, undefined], 1, 4)).toBe("");
    expect(joinFades(undefined, 0, 4)).toBe("");
  });
});
