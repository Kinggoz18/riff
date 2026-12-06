import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { resolveFfmpeg } from "../ffmpeg/bin.js";
import { beatCuts, readBeats, sectionsLine, trackSections } from "./beats.js";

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
