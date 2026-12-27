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
  it("calls whoever was not looked at what their own words say they are, where nobody beside them is the same", () => {
    const maya = { name: "Maya", description: "woman, 30s, curly black hair, denim jacket" }, sam = { name: "Sam", description: "man, 40s, bald, grey apron" };
    expect([...seenLabels([maya, sam])]).toEqual([["maya", "the woman"], ["sam", "the man"]]);
    // Somebody the words already speak of so is somebody else.
    expect([...seenLabels([sam], "Sam slides a coin to the man behind the glass.")]).toEqual([]);
    expect([...seenLabels([maya, sam], "Maya nods at the man behind the glass; Sam waits.")]).toEqual([["maya", "the woman"]]);
    expect([...seenLabels([{ name: "The Driver", description: "" }], "The Driver waits in the van.")]).toEqual([["the driver", "the Driver"]]);
    expect([...seenLabels([{ name: "Ada", description: "girl, 9, two plaits" }, { name: "The Driver", description: "" }])]).toEqual([["ada", "the girl"], ["the driver", "the Driver"]]);
    // Two of a kind, a creature and somebody nobody described are told apart by nothing here.
    expect([...seenLabels([maya, { name: "Ines", description: "woman, 60s, white bob" }, { name: "Rex", description: "creature, a robot dog on four legs" }, { name: "Bo", description: "" }])]).toEqual([]);
    expect([...seenLabels([sam, { name: "Oren", description: "man, 70s", seen: { short: "the white-haired man", look: "white hair", of: "x" } }])]).toEqual([["oren", "the white-haired man"]]);
  });
  it("calls an animal named for what it is by that name, and nobody by an animal they only share a name with", () => {
    const heron = { name: "Heron", kind: "creature" as const, description: "A tall grey heron: white neck, black crest, long amber beak." }, tortoise = { name: "Tortoise", kind: "creature" as const, description: "old, mossy shell, half-moon glasses" };
    // Its own words speak of "the Heron" all through, and that is nobody else.
    expect([...seenLabels([heron, tortoise], "The Heron looks down at the tortoise.")]).toEqual([["heron", "the heron"], ["tortoise", "the tortoise"]]);
    expect([...seenLabels([{ name: "Old Grey Wolf", description: "an old grey wolf, one torn ear" }, { name: "Mr. Fox", description: "a fox in a waistcoat" }])]).toEqual([["old grey wolf", "the old grey wolf"], ["mr. fox", "the fox"]]);
    const person = (name: string, description: string) => [...seenLabels([{ name, description }]).values()];
    expect(person("Wolf", "a soldier in a grey coat")).toEqual([]);
    expect(person("Fox", "a woman with a fox tattoo on her neck")).toEqual(["the woman"]);
    expect(person("Bear", "man, 40s, huge, beard")).toEqual(["the man"]);
    expect(person("Rose", "pale, rose cheeks, a rose on one sleeve")).toEqual([]);
    expect(person("Fox", "")).toEqual([]);
    // Two herons are told apart by nothing here.
    expect([...seenLabels([heron, { name: "Old Heron", kind: "creature" as const, description: "a heron with one eye" }])]).toEqual([["old heron", "the old heron"]]);
  });
});
