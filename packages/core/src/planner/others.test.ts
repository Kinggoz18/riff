import { describe, expect, it } from "vitest";
import { pictureCheckPrompt, pictureQuestions } from "./picture-check.js";
import { castEntries, castSentence } from "./names.js";
import { bringsOthers, showsCopies } from "./others.js";
import { COPIES_LINE, headCount, pictureRuleLines } from "./picture-rules.js";

describe("whoever a shot shows besides its cast", () => {
  it("is people nobody named, by what they are", () => {
    for (const words of ["wet shoes and dripping sleeves of seated travellers line the aisle", "The other passengers hold on", "A whole crowd turns", "An old woman puts a shawl round him", "Courtiers bow", "The villagers run up the hill", "Two armed guards turn"]) expect(bringsOthers(words), words).toBe(true);
    for (const words of ["Mara drives at Voss", "Rain on a black window", "Four chairs and a table", "Her hand closes on the clasp", "Two figures under the tower", "Both men drive on", "The two women lean back", "She nurses her coffee", "He guards his ribs", "his pupils open wide"]) expect(bringsOthers(words), words).toBe(false);
    expect(headCount("Emil sits by the window, other passengers behind him.", 2, 0)).toBeNull(); expect(headCount("Emil sits by the window.", 2, 0)).toBe(2);
  });
  it("is more of somebody in it, where the words show their kind twice", () => {
    for (const [words, names] of [["Four small round tortoises sit in a row", ["Tortoise"]], ["a thousand ants stand round him", ["Grasshopper", "Ant"]], ["a small round tortoise has not moved", ["Tortoise"]], ["Two wolves", ["Wolf"]], ["the geese scatter", ["Goose"]], ["foxes run", ["The Fox"]], ["thirty copies of Banri", ["Banri"]], ["They are exactly alike", ["Mara"]]] as const) expect(showsCopies(words, names), words).toBe(true);
    for (const [words, names] of [["The Tortoise is already there", ["Tortoise"]], ["A long-legged HARE meets a small round TORTOISE", ["Hare", "Tortoise"]], ["the tortoise's shell", ["Tortoise"]], ["black marks on the wall", ["Mark"]], ["Mara runs at Voss", ["Mara", "Voss"]], ["exactly alike", []]] as const) expect(showsCopies(words, names), words).toBe(false);
  });
  it("is drawn as often as the words say, and never taken for a fault", () => {
    const facts = { words: "Four small round tortoises, exactly alike.", full: 1, backs: [], object: false, identity: true, copies: true };
    expect(pictureRuleLines(facts)).toContain(COPIES_LINE); expect(pictureRuleLines(facts).join(" ")).not.toMatch(/Exactly one person|no twin|no second copy/);
    expect(pictureRuleLines({ ...facts, copies: false }).join(" ")).toContain("Exactly one person is in this picture");
    const ask = { kind: "shot" as const, people: null, castPictures: 1 };
    expect(pictureQuestions({ ...ask, copies: true }).map((row) => row.id)).not.toContain("duplicate"); expect(pictureQuestions(ask).map((row) => row.id)).toContain("duplicate");
    expect(pictureCheckPrompt({ ...ask, copies: true })).not.toContain("a twin");
  });
  it("is allowed for in the cast line of a clip that is cut between angles", () => {
    const use = { source: { type: "reference", id: "r_a" }, role: "identity", strength: 1 } as const, cast = castEntries([{ use, name: "Tortoise" }]);
    expect(castSentence("Four tortoises.", [use], cast, true, true)).toBe("People in frame are limited to Tortoise and whoever else the words show, each the same person in every angle.");
    expect(castSentence("The Tortoise.", [use], cast, true)).toBe("People in frame are limited to Tortoise, each the same person in every angle.");
  });
});
