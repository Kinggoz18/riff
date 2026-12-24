import { describe, expect, it } from "vitest";
import { linesInWords, linesOf, wordsWithLines } from "./shot-lines.js";

const mara = { who: "Mara", line: "Tell me those are the test batch.", delivery: "dry" };
const sol = { who: "Sol", line: "They are now." };

describe("changing what is said in a shot", () => {
  it("puts a new line where the old one stood, in the form the writer gave it", () => {
    const script = 'Mara walks in behind him.\nMARA (quietly): "Tell me those are the test batch."\nSol freezes.';
    expect(wordsWithLines(script, [mara], [{ who: "Mara", line: "Those had better be the test batch." }])).toBe('Mara walks in behind him.\nMARA (quietly): "Those had better be the test batch."\nSol freezes.');
    // Without quotation marks, and said by someone else.
    expect(wordsWithLines("Sol turns.\nSOL: They are now.", [sol], [{ who: "Sol", line: "They were." }])).toBe("Sol turns.\nSOL: They were.");
    expect(wordsWithLines("Sol turns.\nSOL: They are now.", [sol], [{ who: "Mara", line: "They are now." }])).toBe('Sol turns.\nMARA: "They are now."');
  });

  it("takes out a line that is no longer said and adds one after the others", () => {
    const script = 'Two at the oven.\nMARA: "Tell me those are the test batch."\nSOL: "They are now."';
    expect(wordsWithLines(script, [mara, sol], [mara])).toBe('Two at the oven.\nMARA: "Tell me those are the test batch."');
    expect(wordsWithLines(script, [mara, sol], [mara, sol, { who: "Mara", line: "Out." }])).toBe(`${script}\nMARA: "Out."`);
  });

  it("leaves words that hold no line as they are: the lines are sent beside them", () => {
    expect(wordsWithLines("Mara leans in.", [mara], [{ who: "Mara", line: "Out." }])).toBe("Mara leans in.");
    expect(wordsWithLines("Mara leans in.", [], [mara])).toBe("Mara leans in.");
  });

  it("says when only a new sentence can change it", () => {
    expect(wordsWithLines('Mara says "Tell me those are the test batch." to him.', [mara], [])).toBeNull();
    expect(wordsWithLines('Mara says "Tell me those are the test batch." to him.', [mara], [{ who: "Mara", line: "Out." }])).toBe('Mara says "Out." to him.');
  });

  it("gives a new line of a fight an angle of its own", () => {
    const run = 'They circle. Motion: [0-1.4s] Wide shot: Mara vaults the wall. MARA: "Tell me those are the test batch." [1.4-3s] Close-up: a fist closes.';
    const out = wordsWithLines(run, [mara], [mara, sol])!;
    expect(out).toBe('They circle. Motion: [0-1.4s] Wide shot: Mara vaults the wall. MARA: "Tell me those are the test batch." [1.4-3s] Close-up: a fist closes. SOL: "They are now."');
  });

  it("changes the line of the one who says it, whole, whoever else says the same or more", () => {
    const words = 'Rain.\nSOL: "No. Not now."\nMARA: "No."\nThey run.', sols = { who: "Sol", line: "No. Not now." }, maras = { who: "Mara", line: "No." };
    expect(wordsWithLines(words, [sols, maras], [sols])).toBe('Rain.\nSOL: "No. Not now."\nThey run.');
    expect(wordsWithLines(words, [sols, maras], [maras])).toBe('Rain.\nMARA: "No."\nThey run.');
    const both = [{ who: "Sol", line: "Run!" }, { who: "Mara", line: "Run!" }];
    expect(wordsWithLines('SOL: "Run!"\nMARA: "Run!"', both, [both[1]!])).toBe('MARA: "Run!"');
    expect(wordsWithLines('SOL: "Run!"\nMARA: "Run!"', both, [both[0]!, { who: "Mara", line: "Go!" }])).toBe('SOL: "Run!"\nMARA: "Go!"');
    // A new line goes to the place of the same person's, not to the first one that left.
    expect(wordsWithLines(words, [sols, maras], [{ who: "Mara", line: "Yes." }])).toBe('Rain.\nMARA: "Yes."\nThey run.');
    // On one row, as a fight's angles have them.
    expect(wordsWithLines('He turns. SOL: "No." MARA: "No."', [{ who: "Sol", line: "No." }, maras], [{ who: "Sol", line: "No." }])).toBe('He turns. SOL: "No."');
    // Inside sentences, the same words from two people cannot be told apart.
    expect(wordsWithLines('Sol says "Run!" and Mara says "Run!" back.', both, [both[0]!, { who: "Mara", line: "Go!" }])).toBeNull();
  });

  it("takes no direction for speech, and an unquoted line only from someone the film knows", () => {
    for (const words of ["WIDE SHOT: the street at dawn, empty and wet.", "CLOSE-UP: her hands on the wheel.", "POV: the road rushing at us.", "INSERT: the ticking watch.", "ANGLE ON: the door."]) expect(linesInWords(words, [], ["Mara"]), words).toEqual([]);
    expect(linesInWords("Sol turns.\nMARA: Out of my kitchen.", [], ["Mara"])).toEqual([{ who: "MARA", line: "Out of my kitchen." }]);
    expect(linesInWords("Sol turns.\nMARA: Out of my kitchen.", [])).toEqual([]);
  });

  it("reads the lines new words set, and keeps how each was said", () => {
    expect(linesInWords('Mara walks in.\nMARA: "Tell me those are the test batch."\nSOL: "No."', [mara])).toEqual([mara, { who: "SOL", line: "No." }]);
    expect(linesInWords('A sign reads "OPEN".', [])).toEqual([]);
    expect(linesOf({ prompt: 'MARA: "Out."', spec: undefined })).toEqual([{ who: "MARA", line: "Out." }]);
    expect(linesOf({ prompt: "Mara leans in.", spec: { sound: { dialogue: [mara] } } })).toEqual([mara]);
  });
});
