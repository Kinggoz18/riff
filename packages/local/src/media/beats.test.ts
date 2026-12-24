import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { resolveFfmpeg } from "../ffmpeg/bin.js";
import { beatCuts, beatRuns, readBeats, sectionsLine, trackSections } from "./beats.js";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

describe("cutting on the beat", () => {
  it("reads the beats of a sound on this computer", async () => {
    const dir = mkdtempSync(join(tmpdir(), "riff-beats-")); dirs.push(dir);
    const path = join(dir, "clicks.wav");
    // A short loud click every 0.5 s over silence.
    const made = spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", "aevalsrc='if(lt(mod(t,0.5),0.02),0.9*sin(2*PI*1000*t),0)':s=22050:d=4", path], { encoding: "utf8" });
    expect(made.status, made.stderr).toBe(0);
    const beats = await readBeats(path);
    expect(beats.length).toBeGreaterThanOrEqual(6);
    for (const beat of beats) expect(Math.abs(beat * 2 - Math.round(beat * 2))).toBeLessThan(0.06);
  }, 30_000);

  it("makes each shot at a length the model takes and trims it to end on a beat", () => {
    const beats = [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4.2, 4.5, 5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9];
    const cuts = beatCuts([4, 4, 4], beats, (seconds) => Math.max(5, seconds));
    expect(cuts.map((cut) => cut.durationSec)).toEqual([5, 5, 5]);
    expect(cuts[0]!.trimOutMs).toBe(4200);
    expect(beatCuts([4], beats, (s) => s)).toEqual([{ durationSec: 4, trimOutMs: null }]);
  });

  it("puts every cut inside a clip on a beat too, and leaves the last angle to run on past the trim", () => {
    // A song that is a little slower than two beats a second, as real ones are, so nothing planned in round numbers falls on it.
    const beats = Array.from({ length: 60 }, (_, i) => Math.round((i + 1) * 0.53 * 1000) / 1000);
    const shots = [{ durationSec: 7, angles: [{ sec: 1.6 }, { sec: 1 }, { sec: 1.8 }, { sec: 2.6 }] }, { durationSec: 4 }, { durationSec: 6, angles: Array.from({ length: 10 }, () => ({ sec: 0.6 })) }];
    const cuts = beatRuns(shots, beats, (seconds) => Math.max(3, seconds));
    const onBeat = (at: number) => Math.min(...beats.map((beat) => Math.abs(beat - at)));
    let start = 0;
    cuts.forEach((cut, i) => {
      const kept = (cut.trimOutMs ?? cut.durationSec * 1000) / 1000, angles = cut.angles ?? [];
      expect(Number.isInteger(cut.durationSec), String(i)).toBe(true);
      expect(kept, String(i)).toBeLessThanOrEqual(cut.durationSec);
      expect(cut.angles?.length, String(i)).toBe(shots[i]!.angles?.length);
      if (angles.length) expect(angles.reduce((sum, sec) => sum + sec, 0), String(i)).toBeCloseTo(cut.durationSec, 1);
      let at = start;
      // However many of them there are, each is within the half of a tenth that it is told in.
      for (const sec of angles.slice(0, -1)) { at += sec; expect(sec).toBeGreaterThanOrEqual(0.4); expect(sec * 10).toBeCloseTo(Math.round(sec * 10), 6); expect(onBeat(at), `${i} at ${at}`).toBeLessThan(0.061); }
      // The film's own last cut is its end, wherever the track is.
      start += kept; if (i < cuts.length - 1) expect(onBeat(start), `${i} ends at ${start}`).toBeLessThan(0.03);
    });
    // The film is as long as it was planned.
    expect(start).toBeCloseTo(17, 1);
  });

  it("ends a shot on the beat before, where the clip cannot be made long enough for the nearest one", () => {
    // Eight seconds is the longest clip there is, and the beats fall just after each eighth second.
    const beats = Array.from({ length: 80 }, (_, i) => Math.round((i * 0.7 + 0.45) * 1000) / 1000), longest = 8, fit = (seconds: number) => [4, 6, 8].find((value) => value >= seconds) ?? longest;
    const onBeat = (at: number) => Math.min(...beats.map((beat) => Math.abs(beat - at)));
    const runs = Array.from({ length: 4 }, () => ({ durationSec: 8, angles: [{ sec: 2.5 }, { sec: 1.5 }, { sec: 2.8 }, { sec: 1.2 }] })), views = [8, 8, 8, 8];
    for (const cuts of [beatRuns(runs, beats, fit), beatCuts(views, beats, fit)]) {
      let start = 0;
      cuts.forEach((cut, i) => {
        const kept = (cut.trimOutMs ?? cut.durationSec * 1000) / 1000;
        expect(cut.durationSec).toBeLessThanOrEqual(longest);
        let at = start;
        for (const sec of ("angles" in cut ? cut.angles as number[] : []).slice(0, -1)) { at += sec; expect(sec).toBeGreaterThanOrEqual(0.3); expect(onBeat(at), `${i} at ${at}`).toBeLessThan(0.061); }
        if ("angles" in cut) expect((cut.angles as number[]).at(-1), String(i)).toBeGreaterThanOrEqual(0.3);
        start += kept; if (i < cuts.length - 1) expect(onBeat(start), `${i} ends at ${start}`).toBeLessThan(0.03);
      });
    }
  });

  it("cuts a film of single views as it always was, and one with no beats as it was planned", () => {
    const beats = [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4.2, 4.5, 5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9], fit = (seconds: number) => Math.max(5, seconds);
    expect(beatRuns([{ durationSec: 4 }, { durationSec: 4, angles: [{ sec: 4 }] }, { durationSec: 4 }], beats, fit)).toEqual(beatCuts([4, 4, 4], beats, fit));
    expect(beatRuns([{ durationSec: 6, angles: [{ sec: 3 }, { sec: 3 }] }], [], fit)).toEqual([{ durationSec: 6, trimOutMs: null }]);
  });

  it("finds the quiet and loud parts of a song, in sections of at least six seconds", () => {
    const rate = 1000;
    const level = (sec: number) => (sec >= 10 && sec < 20 ? 0.8 : 0.05);
    const samples = Float32Array.from({ length: rate * 30 }, (_, i) => level(i / rate) * Math.sin(i));
    const sections = trackSections(samples, rate);
    expect(sections.map((row) => row.energy)).toEqual(["quiet", "loud", "quiet"]);
    expect(sections.every((row) => row.toSec - row.fromSec >= 6)).toBe(true);
    expect(sectionsLine(sections)).toContain("Match the shots to them");
  });
});
