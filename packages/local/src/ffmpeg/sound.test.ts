import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { LOUDNESS_TOLERANCE, PLATFORM_LOUDNESS_LUFS, ROOM_TONE_LEVEL, SILENCE_MIN_SEC, truePeakDb } from "@riff/core";
import { resolveFfmpeg } from "./bin.js";
import { probeMedia } from "./poster.js";
import { applyGain, filmSound, measureSound, speechSpans } from "./sound.js";
import { cutFades, CUT_FADE_SEC, JOIN_FADE_SEC, stitch } from "./stitch.js";
import { placeVoice } from "./trim.js";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
const scratch = () => { const dir = mkdtempSync(path.join(tmpdir(), "riff-sound-")); dirs.push(dir); return dir; };
const ffmpeg = (args: string[]) => { const made = spawnSync(resolveFfmpeg(), ["-y", ...args], { encoding: "utf8", timeout: 30_000 }); expect(made.status, made.stderr).toBe(0); };
/** A picture with no sound at all, as a clip made with its sound off. */
const silentClip = (dir: string, name: string, duration: number) => { const dest = path.join(dir, name); ffmpeg(["-f", "lavfi", "-i", `testsrc=duration=${duration}:size=128x72:rate=25`, "-pix_fmt", "yuv420p", "-an", dest]); return dest; };
/** A "voice": a tone in a voice's band for `duration` seconds, with a dead-silent floor like a speech model's file. */
const voice = (dir: string, name: string, duration: number, level = 0.2) => { const dest = path.join(dir, name); ffmpeg(["-f", "lavfi", "-i", `sine=frequency=320:duration=${duration}:sample_rate=32000`, "-af", `volume=${level}`, "-ac", "1", dest]); return dest; };
const join = (inputs: string[], out: string, opts: Partial<Parameters<typeof stitch>[4]>) => stitch(inputs, out, () => undefined, new AbortController().signal, { faststart: true, padAspect: null, ...opts });
const line = (file: string, startMs: number, sourceDurationMs: number, chain = true) => ({ path: file, spec: { id: `voice-${startMs}`, assetId: "v", title: "Maya", sourceDurationMs, trimInMs: 0, trimOutMs: null, startMs, volume: 1, role: "voice" as const, chain } });

describe("a cut never falls to dead silence, and leaves at the platform's loudness", () => {
  it("a voice over silent clips, joined as before, is mostly dead silence: the check sees it", async () => {
    const dir = scratch();
    const out = path.join(dir, "dry.mp4");
    await join([silentClip(dir, "a.mp4", 4), silentClip(dir, "b.mp4", 4)], out, { music: [line(voice(dir, "v.wav", 2), 4350, 2000, false)] });
    const dry = await measureSound(out);
    expect(dry.silenceShare).toBeGreaterThan(0.6);
    expect(dry.longestSilenceSec).toBeGreaterThanOrEqual(4);
  }, 60_000);

  it("with the room tone under it, no stretch of the same cut is dead silent, and the voice still stands far above the room", async () => {
    const dir = scratch();
    const out = path.join(dir, "bed.mp4");
    await join([silentClip(dir, "a.mp4", 4), silentClip(dir, "b.mp4", 4)], out, { music: [line(voice(dir, "v.wav", 2), 4350, 2000)], roomTone: ROOM_TONE_LEVEL });
    const bedded = await measureSound(out);
    expect(bedded.longestSilenceSec).toBeLessThan(SILENCE_MIN_SEC);
    expect(bedded.silenceShare).toBe(0);
    expect((await probeMedia(out)).durationSec).toBeCloseTo(8, 0);
    // The room alone is very quiet: a cut of only room tone measures far under the voiced one.
    const room = path.join(dir, "room.mp4");
    await join([silentClip(dir, "c.mp4", 4)], room, { roomTone: ROOM_TONE_LEVEL });
    const alone = await measureSound(room);
    expect(alone.longestSilenceSec).toBeLessThan(SILENCE_MIN_SEC);
    expect(alone.lufs === null || alone.lufs < (bedded.lufs ?? 0) - 12).toBe(true);
  }, 90_000);

  it("a silent film by choice stays silent: no room tone is added unless asked for", async () => {
    const dir = scratch();
    const out = path.join(dir, "silent.mp4");
    await join([silentClip(dir, "a.mp4", 3)], out, {});
    expect((await probeMedia(out)).hasAudio).toBe(false);
  }, 60_000);

  it("one gain brings the cut to the platform's loudness, within the tolerance, with the picture untouched", async () => {
    const dir = scratch();
    const out = path.join(dir, "cut.mp4");
    await join([silentClip(dir, "a.mp4", 6)], out, { music: [line(voice(dir, "v.wav", 5, 0.05), 350, 5000)], roomTone: ROOM_TONE_LEVEL });
    const before = await measureSound(out);
    expect(before.lufs).not.toBeNull();
    expect(Math.abs(before.lufs! - PLATFORM_LOUDNESS_LUFS)).toBeGreaterThan(LOUDNESS_TOLERANCE);
    const levelled = path.join(dir, "levelled.mp4");
    await applyGain(out, levelled, PLATFORM_LOUDNESS_LUFS - before.lufs!, { faststart: true });
    const after = await measureSound(levelled);
    expect(Math.abs(after.lufs! - PLATFORM_LOUDNESS_LUFS)).toBeLessThanOrEqual(LOUDNESS_TOLERANCE);
    const [a, b] = [await probeMedia(out), await probeMedia(levelled)];
    expect([b.width, b.height]).toEqual([a.width, a.height]);
    expect(b.durationSec).toBeCloseTo(a.durationSec!, 1);
  }, 90_000);
});

describe("a cut's peaks", () => {
  it("are left alone by the encoder's own savings where it lets them be turned off, and a build without that still encodes", () => {
    expect(filmSound(() => true).join(" ")).toBe("-c:a aac -b:a 192k -aac_is 0 -aac_coder fast -ar 48000 -ac 2");
    expect(filmSound(() => false).join(" ")).toBe("-c:a aac -b:a 192k -ar 48000 -ac 2");
  });

  it("are held as they come out of the encoder, not only as they go in, with the picture copied", async () => {
    const dir = scratch(), cut = path.join(dir, "cut.mp4"), levelled = path.join(dir, "levelled.mp4");
    // A thump and a hit of noise on every beat: what an encoder adds the most to.
    ffmpeg(["-f", "lavfi", "-i", "testsrc=duration=8:size=128x72:rate=25", "-f", "lavfi", "-i", "aevalsrc='0.2*(0.9*exp(-18*mod(t,0.5))*sin(2*PI*55*t)+0.8*exp(-60*mod(t,0.25))*(2*random(0)-1)+0.25*sin(2*PI*220*t))':s=48000:d=8", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "320k", "-shortest", cut]);
    const before = await measureSound(cut);
    await applyGain(cut, levelled, PLATFORM_LOUDNESS_LUFS - before.lufs!, { faststart: true });
    const said = spawnSync(resolveFfmpeg(), ["-hide_banner", "-nostats", "-i", levelled, "-vn", "-af", "ebur128=peak=true", "-f", "null", "-"], { encoding: "utf8" }).stderr;
    expect(truePeakDb(said)).toBeLessThanOrEqual(-1);
    expect(Math.abs((await measureSound(levelled)).lufs! - PLATFORM_LOUDNESS_LUFS)).toBeLessThanOrEqual(LOUDNESS_TOLERANCE);
    const frames = (file: string) => spawnSync(resolveFfmpeg(), ["-v", "error", "-i", file, "-an", "-c:v", "copy", "-f", "md5", "-"], { encoding: "utf8" }).stdout;
    expect(frames(levelled)).toBe(frames(cut));
    expect(readdirSync(dir).sort()).toEqual(["cut.mp4", "levelled.mp4"]);
  }, 60_000);
});

describe("where the words are", () => {
  it("finds the speech in a voice with a pause in it", async () => {
    const dir = scratch();
    const paused = path.join(dir, "paused.wav");
    // 1 s of voice, 0.8 s of nothing, 1.2 s of voice.
    ffmpeg(["-f", "lavfi", "-i", "sine=frequency=320:duration=1:sample_rate=32000", "-f", "lavfi", "-i", "anullsrc=r=32000:cl=mono:d=0.8", "-f", "lavfi", "-i", "sine=frequency=300:duration=1.2:sample_rate=32000", "-filter_complex", "[0][1][2]concat=n=3:v=0:a=1", "-ac", "1", paused]);
    const spans = await speechSpans(paused);
    expect(spans).toHaveLength(2);
    expect(spans[0]![0]).toBeLessThan(80);
    expect(Math.abs(spans[0]![1] - 1000)).toBeLessThan(120);
    expect(Math.abs(spans[1]![0] - 1800)).toBeLessThan(120);
    expect(Math.abs(spans[1]![1] - 3000)).toBeLessThan(120);
  }, 60_000);

  it("a voice laid into its clip starts where the line starts, and the sound is as long as the clip", async () => {
    const dir = scratch();
    const placed = path.join(dir, "placed.wav");
    await placeVoice(voice(dir, "v.wav", 2), placed, 350, 6);
    expect((await probeMedia(placed)).durationSec).toBeCloseTo(6, 1);
    const spans = await speechSpans(placed);
    expect(spans).toHaveLength(1);
    expect(Math.abs(spans[0]![0] - 350)).toBeLessThan(120);
    expect(Math.abs(spans[0]![1] - 2350)).toBeLessThan(120);
  }, 60_000);

  it("a sound with nothing to tell apart gives no times, and a file with no sound gives none", async () => {
    const dir = scratch();
    expect(await speechSpans(voice(dir, "steady.wav", 3))).toEqual([]);
    expect(await speechSpans(silentClip(dir, "mute.mp4", 2))).toEqual([]);
  }, 60_000);
});

describe("clips that carry their own sound fade for a moment at each cut", () => {
  it("fades in after a cut and out before one, longer where the join continues, never at the ends of the cut", () => {
    expect(cutFades(undefined, 0, 3, 4)).toBe(`,afade=t=out:st=${(4 - CUT_FADE_SEC).toFixed(3)}:d=${CUT_FADE_SEC}`);
    expect(cutFades(undefined, 1, 3, 4)).toBe(`,afade=t=in:d=${CUT_FADE_SEC},afade=t=out:st=${(4 - CUT_FADE_SEC).toFixed(3)}:d=${CUT_FADE_SEC}`);
    expect(cutFades(undefined, 2, 3, 4)).toBe(`,afade=t=in:d=${CUT_FADE_SEC}`);
    expect(cutFades([undefined, "continue", undefined], 1, 3, 4)).toBe(`,afade=t=in:d=${JOIN_FADE_SEC},afade=t=out:st=${(4 - CUT_FADE_SEC).toFixed(3)}:d=${CUT_FADE_SEC}`);
    expect(cutFades(undefined, 0, 1, 4)).toBe("");
  });
});
