import { describe, expect, it } from "vitest";
import type { Shot } from "../types.js";
import { endPicturesDue, endPictureWait, firstFrameOf } from "./end-picture.js";

const shot = (index: number, over: Partial<Shot> = {}): Shot => ({ id: `s${index + 1}`, index, prompt: "Mara looks up. Ends with: Mara at the window.", cut: "hard", cameraPresetId: "static", startImageAssetId: `pic${index + 1}`, endImageAssetId: null, latestGenerationId: null, spec: { subjects: [] }, ...over }) as unknown as Shot;
const on = (index: number, over: Partial<Shot> = {}) => shot(index, { cut: "continue", startImageAssetId: null, ...over });
const enters = { spec: { subjects: [{ castId: "c", label: "Pip", action: "", enters: true }] } } as unknown as Partial<Shot>;

describe("the frame a shot opens on", () => {
  it("is its own picture for shot 1 and every hard cut", () => {
    expect(firstFrameOf(shot(0), [shot(0)])).toEqual({ assetId: "pic1" });
    const bare = shot(1, { startImageAssetId: null });
    expect(firstFrameOf(bare, [shot(0), bare])).toEqual({ waitsFor: "picture", shot: bare });
  });
  it("is where the shot before ends, for one that carries on from it: its clip's last frame, else the picture it ends on, else its view while the camera holds", () => {
    const first = shot(0), second = on(1), third = on(2), all = [first, second, third];
    expect(firstFrameOf(third, all)).toEqual({ assetId: "pic1" });
    expect(firstFrameOf(third, all, { s2: "last2" })).toEqual({ assetId: "last2" });
    expect(firstFrameOf(second, [{ ...first, endImageAssetId: "end1" }, second])).toEqual({ assetId: "end1" });
    // A camera that moved leaves the view behind: only the clip knows where it came to.
    const pans = shot(0, { cameraPresetId: "pan-right" });
    expect(firstFrameOf(second, [pans, second])).toEqual({ waitsFor: "clip", shot: pans });
    expect(firstFrameOf(second, [pans, second], { s1: "last1" })).toEqual({ assetId: "last1" });
    // Nor does its first frame show someone who has come in since.
    const met = shot(0, enters);
    expect(firstFrameOf(second, [met, second])).toEqual({ waitsFor: "clip", shot: met });
    expect(firstFrameOf(second, [{ ...met, endImageAssetId: "end1" }, second])).toEqual({ assetId: "end1" });
  });
});

describe("what an end picture waits for", () => {
  it("is said in one plain line, and nothing is said when it can be made", () => {
    expect(endPictureWait(shot(0), [shot(0)])).toBeNull();
    expect(endPictureWait(on(1), [shot(0), on(1)])).toBeNull();
    const bare = shot(0, { startImageAssetId: null });
    expect(endPictureWait(bare, [bare])).toBe("Make the shot's picture first.");
    expect(endPictureWait(on(1), [bare, on(1)])).toBe("Make shot 1's picture first. This shot carries on from it.");
    expect(endPictureWait(on(1), [shot(0, { cameraPresetId: "push-in" }), on(1)])).toBe("Make shot 1's clip first. This shot carries on from it.");
    const open = shot(0, { prompt: "Mara looks up." });
    expect(endPictureWait(open, [open])).toMatch(/^Say how the shot ends in its prompt first/);
    const blocked = shot(0, { spec: { blocking: "model" } } as unknown as Partial<Shot>);
    expect(endPictureWait(blocked, [blocked])).toBe("A blocked shot ends where its layout ends.");
  });
});

describe("end pictures made without being asked for", () => {
  it("a shot that carries on gets one only where it is what shows someone who comes in, on a model that takes frames alone", () => {
    const due = (shots: Shot[], framesOnly: boolean) => endPicturesDue(shots, { framesOnly: () => framesOnly }).map((row) => row.id);
    const has = shot(0, { endImageAssetId: "end1" });
    expect(due([has, on(1, enters)], true)).toEqual(["s2"]);
    expect(due([has, on(1, enters)], false)).toEqual([]);
    expect(due([has, on(1)], true)).toEqual([]);
    expect(due([has, on(1, { ...enters, cameraPresetId: "pan-left" })], true)).toEqual([]);
    // A hard cut with its picture is as it was, whatever the model takes.
    expect(due([shot(0), shot(1, { cameraPresetId: "pan-left" })], false)).toEqual(["s1"]);
  });
});
