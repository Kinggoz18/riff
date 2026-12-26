import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { resolveFfmpeg } from "./bin.js";
import { probeMedia } from "./poster.js";
import { cropFilter, JOIN_AT_ONCE, joinRounds, stitch, tempoChain } from "./stitch.js";
import { sampleFrames } from "../media/metrics.js";
import { flattenAlpha, stillToClip, stillToOverlay, trimAudio } from "./trim.js";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function makeClip(dir: string, name: string, opts: { duration: number; size?: string; audio: boolean; source?: string }): string {
  const dest = path.join(dir, name);
  const args = ["-y", "-f", "lavfi", "-i", `${opts.source ?? "testsrc"}=duration=${opts.duration}:size=${opts.size ?? "128x72"}:rate=25`];
  if (opts.audio) args.push("-f", "lavfi", "-i", `sine=frequency=440:duration=${opts.duration}:sample_rate=44100`);
  args.push("-pix_fmt", "yuv420p", "-shortest", dest);
  const made = spawnSync(resolveFfmpeg(), args, { encoding: "utf8", timeout: 20_000 });
  expect(made.status, made.stderr).toBe(0);
  return dest;
}
const base0 = () => ({ faststart: true, padAspect: null as string | null });
const base = base0();
const run = (inputs: string[], out: string, opts: Parameters<typeof stitch>[4]) => stitch(inputs, out, () => undefined, new AbortController().signal, opts);
/** Share of picture bytes that differ noticeably; re-encodes are close but never byte identical. */
const differs = (a: Buffer, b: Buffer) => { let n = 0; const len = Math.min(a.length, b.length); for (let i = 54; i < len; i++) if (Math.abs(a[i]! - b[i]!) > 40) n++; return n / len; };
const scratch = (label: string) => { const dir = mkdtempSync(path.join(tmpdir(), `riff-fx-${label}-`)); dirs.push(dir); return dir; };

describe("tempo and crop filters", () => {
  it("chains atempo inside its 0.5 to 2 range", () => {
    expect(tempoChain(1.5)).toBe("atempo=1.5000");
    expect(tempoChain(4)).toBe("atempo=2.0000,atempo=2.0000");
    expect(tempoChain(0.25)).toBe("atempo=0.5000,atempo=0.5000");
  });
  it("keeps crop windows even sized", () => { expect(cropFilter({ zoom: 2, x: 0.5, y: 0 })).toContain("trunc(iw/2/2)*2"); });
});

describe("clip effects render", () => {
  it("speed 2x halves the clip and 0.5x doubles it, with audio kept in step", async () => {
    const dir = scratch("speed");
    const a = makeClip(dir, "a.mp4", { duration: 2, audio: true });
    const fast = path.join(dir, "fast.mp4"); const slow = path.join(dir, "slow.mp4");
    await run([a], fast, { ...base, effects: [{ speed: 2 }] });
    await run([a], slow, { ...base, effects: [{ speed: 0.5 }] });
    const f = await probeMedia(fast); const s = await probeMedia(slow);
    expect(f.durationSec).toBeGreaterThan(0.85); expect(f.durationSec).toBeLessThan(1.2);
    expect(s.durationSec).toBeGreaterThan(3.8); expect(s.durationSec).toBeLessThan(4.2);
    expect(f.hasAudio).toBe(true);
  }, 60_000);

  it("volume 0 mutes the clip's sound without dropping the track", async () => {
    const dir = scratch("volume");
    const a = makeClip(dir, "a.mp4", { duration: 1, audio: true });
    const out = path.join(dir, "mute.mp4");
    await run([a], out, { ...base, effects: [{ volume: 0 }] });
    const loud = spawnSync(resolveFfmpeg(), ["-i", out, "-af", "volumedetect", "-f", "null", "-"], { encoding: "utf8" });
    expect((await probeMedia(out)).hasAudio).toBe(true);
    expect(loud.stderr).toMatch(/max_volume: -(9\d|inf)/);
  }, 30_000);

  it("zoom crop keeps the canvas size and text draws over its time range", async () => {
    const dir = scratch("crop");
    const a = makeClip(dir, "a.mp4", { duration: 2, audio: false });
    const out = path.join(dir, "crop.mp4");
    await run([a], out, { ...base, canvas: { width: 128, height: 72, fit: "crop" }, effects: [{ crop: { zoom: 2, x: 0.5, y: 0.5 }, texts: [{ id: "t1", text: "Hello", startMs: 500, endMs: 1500, x: 0.5, y: 0.5, size: 0.2, color: "#ffffff" }] }] });
    const probe = await probeMedia(out);
    expect(probe.width).toBe(128); expect(probe.height).toBe(72);
    expect(probe.durationSec).toBeGreaterThan(1.8);
    const plain = path.join(dir, "plain.mp4");
    await run([a], plain, { ...base, canvas: { width: 128, height: 72, fit: "crop" }, effects: [{ crop: { zoom: 2, x: 0.5, y: 0.5 } }] });
    const frame = (file: string, at: number) => spawnSync(resolveFfmpeg(), ["-ss", String(at), "-i", file, "-frames:v", "1", "-f", "image2pipe", "-vcodec", "bmp", "-"], { maxBuffer: 1 << 24 }).stdout;
    expect(differs(frame(out, 1), frame(plain, 1))).toBeGreaterThan(0.02);
    expect(differs(frame(out, 0.1), frame(plain, 0.1))).toBeLessThan(0.01);
  }, 60_000);

  it("a transition overlaps two clips so the edit is shorter by its length", async () => {
    const dir = scratch("transition");
    const a = makeClip(dir, "a.mp4", { duration: 2, audio: true });
    const b = makeClip(dir, "b.mp4", { duration: 2, audio: true, source: "smptebars" });
    const out = path.join(dir, "fade.mp4");
    await run([a, b], out, { ...base, effects: [undefined, { transitionIn: { kind: "fade", durationMs: 1000 } }] });
    const probe = await probeMedia(out);
    expect(probe.durationSec).toBeGreaterThan(2.8); expect(probe.durationSec).toBeLessThan(3.25);
    expect(probe.hasAudio).toBe(true);
  }, 60_000);
});

describe("a film of many clips", () => {
  it("never opens more than a few clips at once, however many there are", () => {
    for (const clips of [1, 2, 4, 5, 10, 17, 60]) {
      const rounds = joinRounds(clips);
      expect(Math.max(...rounds.flat())).toBeLessThanOrEqual(JOIN_AT_ONCE);
      // Every round takes in all that the one before it left, and the last one leaves one file.
      let left = clips;
      for (const round of rounds) { expect(round.reduce((sum, n) => sum + n, 0)).toBe(left); left = round.length; }
      expect(left).toBe(1);
    }
  });

  it("joins ten clips in order with a transition across two groups, the picture and the sound in step", async () => {
    const dir = scratch("many");
    const colours = ["red", "lime", "blue", "white", "yellow", "magenta", "cyan", "gray", "orange", "purple"];
    // One of them is under a second long, and each has a tone of its own pitch.
    const seconds = colours.map((_, i) => (i === 6 ? 0.8 : 1.2));
    const clips = colours.map((colour, i) => {
      const dest = path.join(dir, `${i}.mp4`);
      const made = spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", `color=c=${colour}:s=64x112:d=${seconds[i]}:r=24`, "-f", "lavfi", "-i", `sine=frequency=${300 + i * 100}:duration=${seconds[i]}:sample_rate=48000`, "-pix_fmt", "yuv420p", "-shortest", dest], { encoding: "utf8" });
      expect(made.status, made.stderr).toBe(0);
      return dest;
    });
    const fractions: number[] = [], out = path.join(dir, "film.mp4");
    // Clip 5 is the first of its group, so its fade crosses into the group before it.
    await stitch(clips, out, (fraction) => { fractions.push(fraction); }, new AbortController().signal, { ...base, effects: colours.map((_, i) => (i === 4 ? { transitionIn: { kind: "fade", durationMs: 400 } } : undefined)) });
    const total = seconds.reduce((sum, s) => sum + s, 0) - 0.4, probe = await probeMedia(out);
    expect(probe.durationSec!).toBeGreaterThan(total - 0.25); expect(probe.durationSec!).toBeLessThan(total + 0.25);
    expect(probe.hasAudio).toBe(true);
    // The colour half way through each clip is that clip's own.
    const frames = await sampleFrames(out, { fps: 30, seconds: total, width: 16 });
    let start = 0; const seen = colours.map((_, i) => { const at = start + seconds[i]! / 2; start += seconds[i]! - (i === 3 ? 0.4 : 0); const f = frames[Math.min(frames.length - 1, Math.round(at * 30))]!; return [f.rgb[0]!, f.rgb[1]!, f.rgb[2]!]; });
    const want = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 255], [255, 255, 0], [255, 0, 255], [0, 255, 255], [128, 128, 128], [255, 165, 0], [128, 0, 128]];
    seen.forEach((rgb, i) => { for (let c = 0; c < 3; c++) expect(Math.abs(rgb[c]! - want[i]![c]!), `${colours[i]} ${rgb.join(",")}`).toBeLessThan(45); });
    // Progress only goes forward, and gets there.
    expect(fractions.every((value, i) => i === 0 || value >= fractions[i - 1]! - 1e-9)).toBe(true);
    expect(fractions.at(-1)).toBe(1);
    // The files each round joined are gone as soon as they are used: a long film does not fill the disk either.
    expect(readdirSync(dir).filter((name) => /^(normalized|joined)-/.test(name))).toEqual([]);
  }, 120_000);
});

describe("second video track and sound track", () => {
  it("lays an overlay and a sound clip over the edit at their start times", async () => {
    const dir = scratch("tracks");
    const a = makeClip(dir, "a.mp4", { duration: 3, audio: false });
    const over = makeClip(dir, "over.mp4", { duration: 1, audio: true, source: "smptebars" });
    const snd = makeClip(dir, "snd.mp4", { duration: 1, audio: true });
    const out = path.join(dir, "out.mp4");
    const spec = { assetId: "x", title: "t", sourceDurationMs: 1000, trimInMs: 0, trimOutMs: null };
    await run([a], out, { ...base,
      overlays: [{ path: over, spec: { ...spec, id: "o1", startMs: 1000, x: 0.75, y: 0.25, scale: 0.4, opacity: 1, volume: 0 } }],
      music: [{ path: snd, spec: { ...spec, id: "m1", startMs: 500, volume: 1 } }],
    });
    const probe = await probeMedia(out);
    expect(probe.hasAudio).toBe(true);
    expect(probe.durationSec).toBeGreaterThan(2.8); expect(probe.durationSec).toBeLessThan(3.25);
    const frame = (at: number) => spawnSync(resolveFfmpeg(), ["-ss", String(at), "-i", out, "-frames:v", "1", "-f", "image2pipe", "-vcodec", "bmp", "-"], { maxBuffer: 1 << 24 }).stdout;
    const plain = path.join(dir, "plain.mp4");
    await run([a], plain, base);
    const plainFrame = (at: number) => spawnSync(resolveFfmpeg(), ["-ss", String(at), "-i", plain, "-frames:v", "1", "-f", "image2pipe", "-vcodec", "bmp", "-"], { maxBuffer: 1 << 24 }).stdout;
    expect(differs(frame(0.2), plainFrame(0.2))).toBeLessThan(0.01);
    expect(differs(frame(1.5), plainFrame(1.5))).toBeGreaterThan(0.02);
  }, 60_000);

  it("a Planner cut mixes a voice on top and lowers the music while it speaks", async () => {
    const dir = scratch("duck");
    const a = makeClip(dir, "a.mp4", { duration: 4, audio: false });
    const bed = makeClip(dir, "bed.mp4", { duration: 6, audio: true });
    const voice = makeClip(dir, "voice.mp4", { duration: 1, audio: true });
    const mix = async (name: string, duck: boolean) => {
      const out = path.join(dir, name);
      await run([a], out, { ...base, music: [
        { path: voice, spec: { id: "voice-1", assetId: "v", title: "Maya", sourceDurationMs: 1000, trimInMs: 0, trimOutMs: null, startMs: 2000, volume: 1, role: "voice" } },
        { path: bed, spec: { id: "music", assetId: "m", title: "Bed", sourceDurationMs: 6000, trimInMs: 0, trimOutMs: 4000, startMs: 0, volume: 0.6, role: "music", duck } },
      ] });
      return out;
    };
    const ducked = await mix("ducked.mp4", true);
    const plain = await mix("plain.mp4", false);
    const probe = await probeMedia(ducked);
    expect(probe.hasAudio).toBe(true);
    expect(probe.durationSec).toBeGreaterThan(3.8); expect(probe.durationSec).toBeLessThan(4.25);
    const level = (file: string, from: number) => Number(/mean_volume: (-?[\d.]+) dB/.exec(spawnSync(resolveFfmpeg(), ["-ss", String(from), "-t", "0.6", "-i", file, "-af", "volumedetect", "-f", "null", "-"], { encoding: "utf8" }).stderr)?.[1]);
    // Before the line the bed plays the same; while the voice speaks the ducked bed is lower, so the mix is quieter.
    expect(Math.abs(level(ducked, 0.6) - level(plain, 0.6))).toBeLessThan(1);
    expect(level(ducked, 2.2)).toBeLessThan(level(plain, 2.2) - 1);
  }, 60_000);

  it("keeps transparency from an alpha WebM overlay and trims it by its own range", async () => {
    const dir = scratch("alpha");
    const baseClip = path.join(dir, "base.mp4");
    expect(spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", "color=c=green:s=128x72:d=3:r=25", "-pix_fmt", "yuv420p", baseClip]).status).toBe(0);
    const clear = path.join(dir, "clear.webm");
    const made = spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", "color=c=red:s=128x72:d=3:r=25,format=yuva420p,geq=lum='lum(X,Y)':cb='cb(X,Y)':cr='cr(X,Y)':a='if(lt(X,64),255,0)'", "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-auto-alt-ref", "0", clear], { encoding: "utf8", timeout: 30_000 });
    expect(made.status, made.stderr).toBe(0);
    const out = path.join(dir, "out.mp4");
    const spec = { id: "o1", assetId: "x", title: "t", sourceDurationMs: 3000, trimInMs: 1000, trimOutMs: 2000, startMs: 500, x: 0.5, y: 0.5, scale: 1, opacity: 1, volume: 0 };
    await run([baseClip], out, { ...base0(), overlays: [{ path: clear, spec }] });
    const pixel = (at: number, x: number) => spawnSync(resolveFfmpeg(), ["-ss", String(at), "-i", out, "-frames:v", "1", "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1"], { maxBuffer: 1 << 24 }).stdout.subarray((36 * 128 + x) * 3, (36 * 128 + x) * 3 + 3);
    const left = pixel(1, 10), right = pixel(1, 118);
    expect(left[0]).toBeGreaterThan(150); expect(left[1]).toBeLessThan(90); // opaque half shows red
    expect(right[1]).toBeGreaterThan(90); expect(right[0]).toBeLessThan(90); // transparent half shows the green base
    const after = pixel(2.2, 10); expect(after[0]).toBeLessThan(90); // trimmed range has ended
  }, 90_000);
});

describe("photo overlays", () => {
  it("lays a photo with a clear background over the edit for its hold, the clear part showing the clip below", async () => {
    const dir = scratch("photo-over");
    const baseClip = path.join(dir, "base.mp4");
    expect(spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", "color=c=green:s=128x72:d=3:r=25", "-pix_fmt", "yuv420p", baseClip]).status).toBe(0);
    // A PNG whose left half is red and right half is clear, as a cutout is.
    const png = path.join(dir, "photo.png");
    const drawn = spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", "color=c=red:s=128x72,format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(lt(X,64),255,0)'", "-frames:v", "1", png], { encoding: "utf8" });
    expect(drawn.status, drawn.stderr).toBe(0);
    const held = path.join(dir, "held.webm");
    await stillToOverlay(png, held, 1000);
    expect((await probeMedia(held)).durationSec).toBeGreaterThan(0.9);
    const out = path.join(dir, "out.mp4");
    const spec = { id: "o1", assetId: "x", title: "t", media: "still" as const, sourceDurationMs: 1000, trimInMs: 0, trimOutMs: null, startMs: 500, x: 0.5, y: 0.5, scale: 1, opacity: 1, volume: 0 };
    await run([baseClip], out, { ...base0(), overlays: [{ path: held, spec }] });
    const pixel = (at: number, x: number) => spawnSync(resolveFfmpeg(), ["-ss", String(at), "-i", out, "-frames:v", "1", "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1"], { maxBuffer: 1 << 24 }).stdout.subarray((36 * 128 + x) * 3, (36 * 128 + x) * 3 + 3);
    const left = pixel(1, 10), right = pixel(1, 118);
    expect(left[0]).toBeGreaterThan(150); expect(left[1]).toBeLessThan(90); // the photo shows
    expect(right[1]).toBeGreaterThan(90); expect(right[0]).toBeLessThan(90); // its clear part shows the clip below
    expect(pixel(0.2, 10)[0]).toBeLessThan(90); // before it starts
    expect(pixel(2.2, 10)[0]).toBeLessThan(90); // its hold has ended
  }, 90_000);
});

describe("per-clip fit", () => {
  it("pads one clip inside a canvas that crops the others", async () => {
    const dir = scratch("fit");
    const a = makeClip(dir, "a.mp4", { duration: 2, audio: false });
    const b = makeClip(dir, "b.mp4", { duration: 2, audio: false });
    const out = path.join(dir, "out.mp4");
    await run([a, b], out, { ...base, canvas: { width: 128, height: 128, fit: "crop" }, effects: [undefined, { fit: "pad" }] });
    const frames = await sampleFrames(out, { count: 8, width: 64 });
    const topRow = (frame: { width: number; rgb: Uint8Array }) => { let sum = 0; for (let x = 0; x < frame.width; x++) sum += frame.rgb[x * 3]! + frame.rgb[x * 3 + 1]! + frame.rgb[x * 3 + 2]!; return sum / (frame.width * 3); };
    const first = frames.slice(0, 3).map(topRow), second = frames.slice(5).map(topRow);
    expect(Math.min(...first)).toBeGreaterThan(40);
    expect(Math.max(...second)).toBeLessThan(25);
  }, 60_000);
});

describe("uploaded sound on the sound track", () => {
  it("trims a sound file and mixes it at its start time with no sound before it", async () => {
    const dir = scratch("sound-file");
    const base3 = makeClip(dir, "base.mp4", { duration: 3, audio: false });
    const wav = path.join(dir, "tone.wav");
    expect(spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=2", wav]).status).toBe(0);
    const cut = path.join(dir, "tone-cut.m4a");
    await trimAudio(wav, cut, 500, 1500);
    expect((await probeMedia(cut)).durationSec).toBeGreaterThan(0.9);
    expect((await probeMedia(cut)).durationSec).toBeLessThan(1.15);
    const out = path.join(dir, "out.mp4");
    const spec = { id: "m1", assetId: "x", title: "tone", sourceDurationMs: 2000, trimInMs: 500, trimOutMs: 1500, startMs: 1500, volume: 1 };
    await run([base3], out, { ...base, music: [{ path: cut, spec }] });
    expect((await probeMedia(out)).hasAudio).toBe(true);
    const mean = (from: number, len: number) => {
      const r = spawnSync(resolveFfmpeg(), ["-ss", String(from), "-t", String(len), "-i", out, "-af", "volumedetect", "-f", "null", "-"], { encoding: "utf8" });
      return Number(/mean_volume:\s+(-?[\d.]+) dB/.exec(r.stderr)?.[1] ?? "NaN");
    };
    expect(mean(0, 1.2)).toBeLessThan(-60);
    expect(mean(1.6, 0.8)).toBeGreaterThan(-35);
  }, 60_000);
});

describe("transparent clip on the main track", () => {
  it("shows the chosen colour behind the transparent half and black by default", async () => {
    const dir = scratch("flatten");
    const clear = path.join(dir, "clear.webm");
    const made = spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", "color=c=red:s=128x72:d=1:r=25,format=yuva420p,geq=lum='lum(X,Y)':cb='cb(X,Y)':cr='cr(X,Y)':a='if(lt(X,64),255,0)'", "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", clear], { encoding: "utf8" });
    expect(made.status, made.stderr).toBe(0);
    const pixel = (file: string, x: number) => spawnSync(resolveFfmpeg(), ["-i", file, "-frames:v", "1", "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1"], { maxBuffer: 1 << 24 }).stdout.subarray((36 * 128 + x) * 3, (36 * 128 + x) * 3 + 3);
    const green = path.join(dir, "green.mp4"), black = path.join(dir, "black.mp4");
    await flattenAlpha(clear, green, "#00b140", 128, 72);
    await flattenAlpha(clear, black, "#000000", 128, 72);
    expect(pixel(green, 10)[0]).toBeGreaterThan(150);
    expect(pixel(green, 118)[1]).toBeGreaterThan(110); expect(pixel(green, 118)[0]).toBeLessThan(60);
    expect(Math.max(...pixel(black, 118))).toBeLessThan(40);
    expect((await probeMedia(green)).width).toBe(128);
  }, 60_000);

  it("makes a photo into a silent clip of the length it holds, with its transparent part on the chosen colour", async () => {
    const dir = scratch("still");
    const picture = path.join(dir, "cutout.png");
    // A red half on the left; the right half is transparent, with the old backdrop's blue still under it.
    const rgba = Buffer.alloc(128 * 72 * 4);
    for (let y = 0; y < 72; y++) for (let x = 0; x < 128; x++) { const at = (y * 128 + x) * 4; rgba.set(x < 64 ? [220, 20, 20, 255] : [20, 20, 220, 0], at); }
    const { default: sharp } = await import("sharp");
    await sharp(rgba, { raw: { width: 128, height: 72, channels: 4 } }).png().toFile(picture);
    const clip = path.join(dir, "still.mp4");
    await stillToClip(picture, clip, 2500, "#00b140", 128, 72);
    const probe = await probeMedia(clip);
    expect(probe.durationSec).toBeGreaterThan(2.4); expect(probe.durationSec).toBeLessThan(2.6);
    expect([probe.width, probe.height, probe.hasAudio]).toEqual([128, 72, false]);
    const pixel = (x: number) => spawnSync(resolveFfmpeg(), ["-i", clip, "-frames:v", "1", "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1"], { maxBuffer: 1 << 24 }).stdout.subarray((36 * 128 + x) * 3, (36 * 128 + x) * 3 + 3);
    expect(pixel(10)[0]).toBeGreaterThan(150);
    // The green it was set on, not the blue left under the transparent part.
    expect(pixel(118)[1]).toBeGreaterThan(110); expect(pixel(118)[2]).toBeLessThan(90);
  }, 60_000);
});
