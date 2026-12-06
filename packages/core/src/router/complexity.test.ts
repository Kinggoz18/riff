import { describe, expect, it } from "vitest";
import type { ReferenceUse } from "../types.js";
import { complexityOf, subjectCount } from "./complexity.js";

const id = (n: string, characterSource?: string): ReferenceUse => ({ source: { type: "reference", id: n }, role: "identity", strength: 1, ...(characterSource ? { characterSource } : {}) });
const base = { references: [] as ReferenceUse[], cameraPresetId: null, durationSec: 4, nativeAudio: false };

describe("complexity", () => {
  it("scores zero for a plain shot", () => {
    expect(complexityOf(base)).toEqual({ score: 0, reasons: [] });
  });

  it.each([
    ["five references", { references: ["a", "b", "c", "d", "e"].map((n) => ({ source: { type: "asset" as const, id: n }, role: "style" as const, strength: 1 })) }, 1],
    ["two people", { references: [id("a1", "alex"), id("b1", "bo")] }, 1],
    ["a hard move", { cameraPresetId: "orbit-left" }, 1],
    ["an easy move", { cameraPresetId: "push-in" }, 0],
    ["nine seconds", { durationSec: 9 }, 1],
    ["eight seconds", { durationSec: 8 }, 0],
    ["native sound", { nativeAudio: true }, 1],
  ])("%s", (_name, over, score) => {
    expect(complexityOf({ ...base, ...over }).score).toBe(score);
  });

  it("adds the points and names the reasons", () => {
    const out = complexityOf({ references: [id("a", "alex"), id("b", "bo")], cameraPresetId: "handheld", durationSec: 10, nativeAudio: true });
    expect(out.score).toBe(4);
    expect(out.reasons).toEqual(["two or more people", "a hard camera move", "a long clip", "native sound"]);
  });

  it("counts one person once however many views they have", () => {
    expect(subjectCount([id("v1", "alex"), id("v2", "alex"), id("v3", "alex")])).toBe(1);
    expect(subjectCount([id("v1"), id("v2")])).toBe(2);
  });
});
