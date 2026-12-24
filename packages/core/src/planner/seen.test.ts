import { describe, expect, it } from "vitest";
import { parseSeen, seenLabels, seenLine } from "./seen.js";

const TWO = '{"people":[{"short":"red-haired knight","look":"short red hair, dented steel armour."},{"short":"The stone giant","look":"grey rock body, one glowing eye"}]}';

describe("what a film's people look like, side by side", () => {
  it("is read in the order the pictures were given, each kept with the picture it came from", () => {
    expect(parseSeen(`Here: ${TWO}`, ["a", "b"])).toEqual([{ short: "the red-haired knight", look: "short red hair, dented steel armour", of: "a" }, { short: "the stone giant", look: "grey rock body, one glowing eye", of: "b" }]);
    expect(parseSeen('{"short":"a fox","look":"red fur"}', ["a"])).toEqual([{ short: "the fox", look: "red fur", of: "a" }]);
  });
  it("is nothing for a picture the reply says nothing useful of", () => {
    expect(parseSeen(TWO, ["a", "b", "c"])[2]).toBeNull();
    expect(parseSeen("I cannot see it.", ["a"])).toEqual([null]);
  });
  it("names each one by it, unless two would share the words", () => {
    const of = "x", cast = [{ name: "Mara", seen: { short: "the red-haired knight", look: "red hair", of } }, { name: "Oren", seen: { short: "the knight", look: "steel", of } }, { name: "Ida", seen: { short: "the Knight", look: "gold", of } }, { name: "Bo" }];
    expect([...seenLabels(cast)]).toEqual([["mara", "the red-haired knight"]]);
    expect(seenLine(cast)).toContain("Mara: red hair; Oren: steel; Ida: gold.");
    expect(seenLine([{ name: "Bo" }])).toBe("");
  });
});
