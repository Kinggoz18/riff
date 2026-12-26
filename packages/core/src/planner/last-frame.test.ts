import { describe, expect, it } from "vitest";
import type { Shot } from "../types.js";
import { parseShotSpec } from "../harness/spec.js";
import { endsUnclear, missingAtStart, neededAtStart, peopleAtEnd } from "./carry.js";
import { LAST_FRAME_PROMPT, parseLastFrame } from "./last-frame.js";

const person = (id: string | undefined) => id !== "cast_jar";
const shot = (index: number, prompt: string, over: object = {}, spec: object = {}) => ({ index, prompt, cut: index ? "continue" : "hard", startImageAssetId: null, latestGenerationId: null, ...over, spec: { subjects: [{ castId: "cast_mara", label: "Mara", action: "" }, { castId: "cast_orlo", label: "Orlo", action: "" }], ...spec } }) as unknown as Shot;

describe("the look at a last frame", () => {
  it("reads a plain count, however it is dressed, and nothing else", () => {
    expect(['{"characters":0}', 'Two men, far off.\n```json\n{ "characters" : 1 }\n```', '{"characters":"2"}', '{"characters": 12, "note":"a crowd"}'].map(parseLastFrame)).toEqual([0, 1, 2, 12]);
    expect(["", "I cannot tell.", '{"characters":"both"}', '{"people":2}', '{"characters":-1}'].map(parseLastFrame)).toEqual([null, null, null, null, null]);
    // Unsure is somebody: a film is never stopped on a doubt.
    expect(LAST_FRAME_PROMPT).toContain("When you are not sure of one, count them.");
  });
  it("is worth asking only before a shot that starts from it with somebody in it", () => {
    const needs = (next: Shot) => neededAtStart(next, person).length, words = "Mara runs at Orlo.";
    expect(needs(shot(1, words))).toBe(2);
    expect([shot(1, words, { cut: "hard" }), shot(1, words, { startImageAssetId: "ast_1" }), shot(0, words), shot(1, "The jar falls.", {}, { subjects: [{ castId: "cast_jar", label: "The jar", action: "" }] }), shot(1, words, {}, { subjects: [] }), shot(1, "The gate swings shut.")].map(needs)).toEqual([0, 0, 0, 0, 0, 0]);
    // Whoever comes into it partway is not looked for in its first frame.
    expect(needs(shot(1, "Mara steps in.", {}, { subjects: [{ castId: "cast_mara", label: "Mara", action: "", enters: true }] }))).toBe(0);
  });
  it("counts over what the plan says, for the take it was made of and no other", () => {
    const next = shot(1, "Mara runs at Orlo."), before = (take: string | null, seen?: string) => shot(0, "[0-3s] Wide: Mara throws Orlo at the pines.", { latestGenerationId: take }, seen ? { endsUnclear: seen } : {});
    expect(missingAtStart(next, before("gen_1"), person)).toEqual([]); expect(missingAtStart(next, before("gen_1", "gen_1"), person)).toEqual(["Mara", "Orlo"]); expect(peopleAtEnd(before("gen_1", "gen_1"), person)).toEqual([]);
    expect(missingAtStart(next, before("gen_2", "gen_1"), person)).toEqual([]); expect(endsUnclear(before(null, "gen_1"))).toBe(false); expect(endsUnclear(before("gen_1", "gen_1"))).toBe(true);
    expect(parseShotSpec({ endsUnclear: "gen_1" }).endsUnclear).toBe("gen_1"); expect(parseShotSpec({ endsUnclear: "a b" })).not.toHaveProperty("endsUnclear"); expect(parseShotSpec({ endsUnclear: true })).not.toHaveProperty("endsUnclear");
  });
});
