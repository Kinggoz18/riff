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
  it("is a crowd told by each of it, by the place it fills, by its hands and heads, or by its work", () => {
    for (const words of ["Every traveller in the carriage is soaked to the skin.", "Each passenger holds a ticket.", "Every man on the deck turns.", "Everybody in the hall stands.", "Everybody else ducks.", "The whole street goes silent.", "A whole village runs up the hill with torches.", "The entire bar turns round.", "The whole train looks up.", "All along the carriage, hands close on the arms of the seats.", "all along the carriage hands close", "In front of them, row after row, heads lift to look.", "She walks in. Heads turn.", "Several bodyguards close in.", "A dozen reporters shout.", "Two more waiters come."]) expect(bringsOthers(words, 2), words).toBe(true);
    for (const words of ["Every window goes dark.", "Every morning he runs.", "Everybody laughs.", "Each man draws his sword.", "Each of them steps back.", "Every single blow lands.", "The whole house shakes.", "The whole train shakes.", "The whole train comes into view.", "The whole city glitters below.", "The whole street lights up.", "The whole room is dark.", "She eats the whole cake.", "Row after row of empty seats.", "All along the wall, old photographs.", "All along the road, lamps go out.", "Her head turns.", "His hands close on the rail.", "Their heads turn together.", "Two tailors' dummies stand by the wall."]) expect(bringsOthers(words, 2), words).toBe(false);
    // Those who are there by their work may be the cast itself: no more of them than it has people.
    expect(["Two tailors hold up nothing at all.", "Three cooks shout over the stove."].map((words) => [bringsOthers(words, 1), bringsOthers(words, 3)])).toEqual([[true, false], [true, false]]);
    expect(headCount("Two tailors hold up nothing at all in front of the Emperor.", 1, 0)).toBeNull(); expect(headCount("The two cooks lean over the pot.", 2, 0)).toBe(2);
  });
  it("is read at once in a text of any length", () => {
    const long = ["every ", "whole ", "all along the ", "row after ", "two ", "a dozen big ", "heads ", "a small round ", "x-", "the - "].map((piece) => piece.repeat(Math.ceil(120_000 / piece.length))), from = performance.now();
    for (const text of long) { bringsOthers(text, 2); showsCopies(text, ["Tortoise", "Ant"]); }
    expect(performance.now() - from).toBeLessThan(2_000);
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
