import { describe, expect, it } from "vitest";
import { integratedLoudness, placeCaptions, PLATFORM_LOUDNESS_LUFS, silenceSpans, soundChecks, soundSpans, truePeakDb, type SoundExpect } from "./sound.js";

const LOG = `[silencedetect @ 0x1] silence_start: 0
[silencedetect @ 0x1] silence_end: 6.18 | silence_duration: 6.18
[silencedetect @ 0x1] silence_start: 9.93
[silencedetect @ 0x1] silence_end: 14.2 | silence_duration: 4.27
[silencedetect @ 0x1] silence_start: 18.0
[Parsed_ebur128_1 @ 0x2] Summary:

  Integrated loudness:
    I:         -25.0 LUFS
    Threshold: -35.2 LUFS
`;

describe("what ffmpeg reported, read", () => {
  it("reads the silent stretches, one still open at the end, and what is left between them", () => {
    const silent = silenceSpans(LOG, 20);
    expect(silent).toEqual([[0, 6180], [9930, 14200], [18000, 20000]]);
    expect(soundSpans(silent, 20000)).toEqual([[6180, 9930], [14200, 18000]]);
    expect(soundSpans([], 3000)).toEqual([[0, 3000]]);
    expect(silenceSpans("", 5)).toEqual([]);
  });
  it("reads the integrated loudness from the summary, and none from a file with no sound", () => {
    expect(integratedLoudness(LOG)).toBe(-25);
    expect(integratedLoudness("Summary:\n  Integrated loudness:\n    I:         -70.0 LUFS")).toBeNull();
    expect(integratedLoudness("nothing")).toBeNull();
  });
  it("reads the true peak from the summary, never the sample peak above it, and none from silence", () => {
    expect(truePeakDb("  True peak:\n    Peak:        9.9 dBFS\nSummary:\n\n  Sample peak:\n    Peak:        0.4 dBFS\n\n  True peak:\n    Peak:        0.9 dBFS\n")).toBe(0.9);
    expect(truePeakDb("Summary:\n  True peak:\n    Peak:       -1.4 dBFS")).toBe(-1.4);
    expect([truePeakDb("Summary:\n  True peak:\n    Peak:        -inf dBFS"), truePeakDb(LOG), truePeakDb("nothing")]).toEqual([null, null, null]);
  });
});

describe("captions follow the words", () => {
  it("a pause in the voice is a pause in the captions, and each piece gets time by its length", () => {
    // "Okay so it is" ... (pause) ... "still cold at four pm"
    const times = placeCaptions(["Okay so it is", "still cold at four pm"], [[200, 1100], [1900, 3300]], 3500);
    expect(times[0]![0]).toBe(200);
    // Each piece gets spoken time by its letters, so the first ends inside the first stretch of speech.
    expect(times[0]![1]).toBeLessThanOrEqual(1100);
    expect(times[1]![0]).toBeGreaterThanOrEqual(times[0]![1]);
    expect(times[1]![1]).toBe(3300);
    // When a piece's words end at a pause, it ends there and the next starts when the voice does: nothing is shown through the pause.
    expect(placeCaptions(["abcd efgh", "ijkl mnop"], [[0, 1000], [2000, 3000]], 3000)).toEqual([[0, 1000], [2000, 3000]]);
    // Nothing is shown before the voice starts or after it ends.
    for (const [from, to] of times) { expect(from).toBeGreaterThanOrEqual(200); expect(to).toBeLessThanOrEqual(3300); expect(to).toBeGreaterThan(from); }
  });
  it("pieces never overlap and keep their order, however the speech is broken up", () => {
    const pieces = ["One two three four five six", "seven eight nine", "ten", "eleven twelve thirteen fourteen"];
    for (const speech of [[[0, 4000]], [[300, 900], [1200, 2000], [2600, 3900]], [[0, 100], [3900, 4000]], [[500, 3500]]] as Array<Array<[number, number]>>) {
      const times = placeCaptions(pieces, speech, 4000);
      expect(times).toHaveLength(pieces.length);
      for (let i = 1; i < times.length; i++) expect(times[i]![0]).toBeGreaterThanOrEqual(times[i - 1]![1] - 1);
    }
  });
  it("with no measured speech the pieces share the span evenly, as before", () => {
    expect(placeCaptions(["a b c", "d e f"], [], 3000)).toEqual([[0, 1500], [1500, 3000]]);
    expect(placeCaptions([], [[0, 100]], 3000)).toEqual([]);
    expect(placeCaptions(["one"], [[400, 900]], 1000)).toEqual([[400, 900]]);
  });
});

describe("the free checks on a cut's sound", () => {
  const hookAd: SoundExpect = { target: PLATFORM_LOUDNESS_LUFS, hook: true, firstVoiceMs: 6180, unvoiced: 0, unsynced: 3, silentByChoice: false };
  it("two saved cuts of a UGC ad fail on silence, loudness and the late first words", () => {
    // Measured on the saved cuts: the draft cut (31.4 s, 70% silent, -25.0 LUFS, first sound at 6.18 s, voices over
    // unsynced mouths) and the lip-synced cut (26.2 s, 64%, -25.6 LUFS, 6.20 s).
    const draft = soundChecks({ durationSec: 31.4, silenceShare: 0.7, longestSilenceSec: 6.18, lufs: -25 }, hookAd);
    expect(draft.map((row) => row.id)).toEqual(["sync", "silence", "loudness", "hook"]);
    const synced = soundChecks({ durationSec: 26.2, silenceShare: 0.64, longestSilenceSec: 6.2, lufs: -25.6 }, { ...hookAd, firstVoiceMs: 6200, unsynced: 0 });
    expect(synced.map((row) => row.id)).toEqual(["silence", "loudness", "hook"]);
    expect(synced.map((row) => row.problem).join(" ")).toMatch(/64% of the cut is dead silent.*quieter than most videos online.*6\.2 s/);
  });
  it("a cut with a bed, at the platform's loudness, that opens on the voice passes", () => {
    expect(soundChecks({ durationSec: 30, silenceShare: 0, longestSilenceSec: 0, lufs: -14.4 }, { ...hookAd, firstVoiceMs: 350, unsynced: 0 })).toEqual([]);
  });
  it("silence the person chose, and a format with its own track, pass the silence check and still answer for loudness", () => {
    const quiet = { durationSec: 20, silenceShare: 1, longestSilenceSec: 20, lufs: null };
    expect(soundChecks(quiet, { target: -14, hook: false, firstVoiceMs: null, unvoiced: 0, unsynced: 0, silentByChoice: true })).toEqual([]);
    expect(soundChecks({ ...quiet, lufs: -22 }, { target: -14, hook: false, firstVoiceMs: null, unvoiced: 0, unsynced: 0, silentByChoice: true }).map((row) => row.id)).toEqual(["loudness"]);
  });
  it("names a line with no voice and a voice over a mouth not made for it; a story is not held to the hook", () => {
    const out = soundChecks({ durationSec: 20, silenceShare: 0, longestSilenceSec: 0, lufs: -14 }, { target: -14, hook: false, firstVoiceMs: 9000, unvoiced: 2, unsynced: 1, silentByChoice: false });
    expect(out.map((row) => row.id)).toEqual(["voice", "sync"]);
    expect(out[0]!.problem).toBe("2 spoken lines have no voice in this cut.");
  });
});
