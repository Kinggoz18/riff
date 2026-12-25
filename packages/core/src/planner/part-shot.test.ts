import { describe, expect, it } from "vitest";
import { angleWords } from "./angles.js";
import { withinHd } from "./fit.js";
import { shotInParts } from "./part-shot.js";

const THINGS = ["the cup", "a knife", "her coat", "his letter", "the lamp", "a chair", "the keys", "an apple", "the radio", "a towel"];
const range = (min: number, max: number) => ({ min, max, durations: [] as number[] });
/** A talk of so many angles of three seconds each, with a line in some of them, written as a planned shot is. */
function talk(count: number, lines: Record<number, string> = {}, sec = 3) {
  const angles = Array.from({ length: count }, (_, i) => ({ sec, size: "medium" as const, camera: "eye level, still", action: `Mara picks up ${THINGS[i]}`, ...(lines[i] ? { says: [lines[i]!] } : {}) }));
  const dialogue = Object.keys(lines).sort((a, b) => Number(a) - Number(b)).map((i) => ({ who: "Mara", line: lines[Number(i)]! }));
  return { durationSec: count * sec, angles, dialogue, prompt: `Mara tells him all of it. Opens with: Mara stands at the sink. Motion: ${angleWords(angles, dialogue)}\nMara has red hair. Setting: a kitchen at night.` };
}

describe("a shot too long for its model", () => {
  it("is parted where it cuts, into the fewest and most even shots, with nothing lost and nothing twice", () => {
    const shot = talk(10, { 1: "I kept it.", 6: "You knew." }), parts = shotInParts(shot, range(3, 15))!;
    expect(parts.map((part) => part.durationSec)).toEqual([15, 15]);
    expect(parts.flatMap((part) => part.angles.map((angle) => angle.action))).toEqual(shot.angles.map((angle) => angle.action));
    expect(parts.map((part) => part.dialogue.map((row) => row.line))).toEqual([["I kept it."], ["You knew."]]);
    for (const angle of shot.angles) expect(parts.filter((part) => part.prompt.split("Motion:")[1]!.includes(`${angle.action}.`)).length, angle.action).toBe(1);
    expect(shotInParts(talk(10), range(3, 10))!.map((part) => part.durationSec)).toEqual([9, 9, 6, 6]);
  });
  it("starts every part's clock at nothing, and tells each of its people and its place", () => {
    const [first, second] = shotInParts(talk(10), range(3, 15))!;
    expect(first!.prompt.startsWith("Mara tells him all of it. Opens with: Mara stands at the sink. Motion: [0-3s]")).toBe(true);
    expect(second!.prompt.startsWith("Mara picks up a chair. Opens with: Mara picks up a chair. Motion: [0-3s]")).toBe(true);
    for (const part of [first!, second!]) { expect(part.prompt).toContain("[12-15s]"); expect(part.prompt.endsWith("\nMara has red hair. Setting: a kitchen at night.")).toBe(true); }
  });
  it("never parts while somebody is still speaking", () => {
    // Said over three angles: thirty words from the fourth on, which the middle of the shot falls inside.
    const long = Array.from({ length: 24 }, (_, i) => `word${i}`).join(" "), parts = shotInParts(talk(8, { 3: long }), range(3, 15))!;
    const holding = parts.find((part) => part.dialogue.length)!, at = holding.angles.findIndex((angle) => angle.says?.length);
    expect(holding.angles.slice(at).reduce((sum, angle) => sum + angle.sec, 0)).toBeGreaterThanOrEqual(24 / 3.2);
  });
  it("is made at lengths the model lists", () => {
    const parts = shotInParts(talk(6), { min: null, max: null, durations: [5, 10] })!;
    expect(parts.map((part) => part.durationSec)).toEqual([10, 10]);
    expect(parts[0]!.prompt).toMatch(/-10s\]/);
  });
  it("keeps the words a person has changed, and two lines that are the same", () => {
    const shot = talk(6, { 0: "Run!", 4: "Run!" }), changed = { ...shot, prompt: shot.prompt.replace("Mara picks up a chair", "Mara throws the lamp") };
    const parts = shotInParts(changed, range(3, 10))!;
    expect(parts.at(-1)!.prompt).toContain("throws the lamp"); expect(parts.at(-1)!.angles.at(-1)!.action).toContain("throws the lamp");
    expect(parts.flatMap((part) => part.dialogue)).toHaveLength(2);
  });
  it("is left alone where it fits, is one view, or has one angle longer than a clip", () => {
    expect(shotInParts(talk(5), range(3, 15))).toBeNull();
    expect(shotInParts(talk(5), range(3, 15) && { min: null, max: null, durations: [] })).toBeNull();
    expect(shotInParts({ prompt: "Mara walks.", durationSec: 30 }, range(3, 15))).toBeNull();
    expect(shotInParts(talk(2, {}, 14), range(3, 10))).toBeNull();
  });
});

describe("a plan held to the HD model too", () => {
  it("makes no draft its HD could not finish", () => {
    expect(withinHd(range(3, 45), 15)).toEqual(range(3, 15));
    expect(withinHd({ min: null, max: null, durations: [4, 8, 12, 20] }, 10)).toEqual({ min: null, max: 10, durations: [4, 8] });
  });
  it("changes nothing where HD makes as much, says nothing, or makes nothing as short as the draft", () => {
    for (const hd of [45, 60, null, undefined, 0, 2]) expect(withinHd(range(3, 45), hd)).toEqual(range(3, 45));
  });
});
