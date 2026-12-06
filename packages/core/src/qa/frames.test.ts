import { describe, expect, it } from "vitest";
import { qaFrameTimes, qaPictureSplit, QA_FRAME_FALLBACK_FPS } from "./frames.js";
import { clipMeasures, measureFindings, measureLine, parseBlank, parseSceneScores, parseStill } from "./measures.js";
import { parseCritique, NO_PICTURES_LINE } from "../harness/critique.js";
import { overallScore, parseSceneScore } from "./parse.js";
import { visionTakesVideo } from "../jobs/vision.js";
import { schemaForRole, imageOnlyVisionSchema, mediaVisionSchema } from "../provider/fake/schemas.js";

describe("frames for the check follow the vision model", () => {
  it("shares the model's picture room between frames and the shot's pictures, frames first", () => {
    expect(qaPictureSplit({ pictureRoom: 12, references: 4, durationSec: 5 })).toEqual({ frames: 8, references: 4 });
    expect(qaPictureSplit({ pictureRoom: 12, references: 9, durationSec: 5 })).toEqual({ frames: 6, references: 6 });
    expect(qaPictureSplit({ pictureRoom: 30, references: 0, durationSec: 5 })).toEqual({ frames: 30, references: 0 });
    expect(qaPictureSplit({ pictureRoom: 1, references: 3, durationSec: 5 })).toEqual({ frames: 1, references: 0 });
  });

  it("falls back to one frame a second only when the model lists no limit", () => {
    expect(QA_FRAME_FALLBACK_FPS).toBe(1);
    expect(qaPictureSplit({ pictureRoom: null, references: 2, durationSec: 6.2 })).toEqual({ frames: 7, references: 2 });
    expect(qaPictureSplit({ pictureRoom: null, references: 0, durationSec: 4, cuts: 1 })).toEqual({ frames: 6, references: 0 });
  });

  it("spreads frames evenly and adds one each side of every planned cut", () => {
    expect(qaFrameTimes({ durationSec: 8, count: 4 })).toEqual([1, 3, 5, 7]);
    const withCut = qaFrameTimes({ durationSec: 8, count: 6, cuts: [4] });
    expect(withCut).toEqual([1, 3, 3.8, 4.2, 5, 7]);
    expect(qaFrameTimes({ durationSec: 0, count: 3 })).toEqual([]);
    // Too few frames for the cuts: they all go to even spacing.
    expect(qaFrameTimes({ durationSec: 8, count: 2, cuts: [4] })).toEqual([2, 6]);
  });

  it("knows when the vision model takes a whole video", () => {
    expect(visionTakesVideo(schemaForRole("qaVision"))).toBe(true);
    expect(visionTakesVideo(imageOnlyVisionSchema())).toBe(false);
    expect(visionTakesVideo(mediaVisionSchema())).toBe(false);
  });
});

describe("free local measures", () => {
  const log = [
    "[freezedetect @ 0x1] lavfi.freezedetect.freeze_start: 0",
    "[freezedetect @ 0x1] lavfi.freezedetect.freeze_duration: 0.8",
    "[freezedetect @ 0x1] lavfi.freezedetect.freeze_end: 0.8",
    "[freezedetect @ 0x1] lavfi.freezedetect.freeze_start: 3.2",
    "[blackdetect @ 0x2] black_start:1.5 black_end:1.75 black_duration:0.25",
  ].join("\n");
  const scores = ["frame:0 pts:0 pts_time:0", "lavfi.scene_score=0.000", "frame:1 pts:1 pts_time:1", "lavfi.scene_score=0.050", "frame:2 pts:2 pts_time:2", "lavfi.scene_score=0.900", "frame:3 pts:3 pts_time:3", "lavfi.scene_score=0.030"].join("\n");

  it("reads stand-stills, blanks and change scores from ffmpeg's output", () => {
    expect(parseStill(log, 4)).toEqual([{ start: 0, end: 0.8 }, { start: 3.2, end: 4 }]);
    expect(parseBlank(log)).toEqual([{ start: 1.5, end: 1.75 }]);
    expect(parseSceneScores(scores)).toHaveLength(4);
  });

  it("flags a still tail, a still head, blank frames and an unplanned cut", () => {
    const m = clipMeasures({ durationSec: 4, log, scores });
    expect(m.cuts).toEqual([2]);
    expect(m.motion).toBe(4);
    const findings = measureFindings(m, 0);
    expect(findings).toEqual([
      { kind: "still-head", seconds: 0.8 },
      { kind: "still-tail", seconds: 0.8 },
      { kind: "blank", seconds: 0.25 },
      { kind: "cuts", found: 1, planned: 0 },
    ]);
    expect(findings.map(measureLine)).toContain("Stands still for the last 0.8 s.");
    expect(measureFindings(m, 1).some((f) => f.kind === "cuts")).toBe(false);
  });

  it("finds nothing in a clip that moves throughout", () => {
    expect(measureFindings(clipMeasures({ durationSec: 4, log: "", scores: "frame:1 pts_time:1\nlavfi.scene_score=0.1" }))).toEqual([]);
  });
});

describe("a take with no pictures is still scored", () => {
  it("reads motion, adherence and realism with identity and style not applicable", () => {
    const text = '{"identity":null,"style":null,"motion":64,"adherence":{"camera":true,"endState":false},"realism":71}';
    const c = parseCritique(text, { pictures: false });
    if ("error" in c) throw new Error("unreadable");
    expect(c).toMatchObject({ identity: null, style: null, motion: 64, realism: 71 });
    expect(c.adherence.endState).toBe(false);
    expect(parseCritique(text)).toEqual({ error: "unreadable" });
    expect(parseSceneScore('{"motion":"x"}')).toEqual({ error: "unreadable" });
    expect(NO_PICTURES_LINE).toContain("null");
  });

  it("gates on the axes that apply", () => {
    expect(overallScore({ identity: null, style: null, motion: 64 })).toBe(64);
    expect(overallScore({ identity: 80, style: 70, motion: null })).toBe(70);
    expect(overallScore({ identity: 80, style: 90 })).toBe(80);
  });
});

describe("trimming dead heads and tails", () => {
  const m = (still: Array<{ start: number; end: number }>, durationSec = 5) => ({ durationSec, still, blank: [], cuts: [], motion: 3 });
  it("cuts a still last stretch, keeping a breath of it", async () => {
    const { deadTrim, deadTrimLine } = await import("./measures.js");
    const t = deadTrim(m([{ start: 4, end: 5 }]));
    expect(t).toEqual({ inMs: 0, outMs: 4200 });
    expect(deadTrimLine(t!, 5)).toBe("Cut 0.8 s at the end where the picture stands still.");
    expect(deadTrim(m([{ start: 0, end: 0.9 }, { start: 4, end: 5 }]))).toEqual({ inMs: 700, outMs: 4200 });
  });
  it("leaves a join alone, a clip with nothing still, and never leaves under a second", async () => {
    const { deadTrim } = await import("./measures.js");
    expect(deadTrim(m([{ start: 4, end: 5 }]), { keepTail: true })).toBeNull();
    expect(deadTrim(m([{ start: 0, end: 1 }]), { keepHead: true })).toBeNull();
    expect(deadTrim(m([]))).toBeNull();
    expect(deadTrim(m([{ start: 0, end: 1.6 }], 2))).toBeNull();
  });
});
