import { describe, expect, it } from "vitest";
import { linesAfterWords, linesInWords, linesOf, specWithLines, withLinesMarked, wordsWithLines } from "./shot-lines.js";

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

  it("says the lines in the order they are given, each where its turn stood", () => {
    const you = { who: "Mara", line: "You first." }, after = { who: "Sol", line: "After you." };
    const script = 'They face each other.\nMARA (dry): "You first."\nSOL: "After you."\nNobody moves.';
    expect(wordsWithLines(script, [you, after], [after, you])).toBe('They face each other.\nSOL: "After you."\nMARA (dry): "You first."\nNobody moves.');
    // One of them changed as well, and one written without quotation marks moved into a row.
    expect(wordsWithLines(script, [you, after], [after, { who: "Mara", line: "Fine." }])).toBe('They face each other.\nSOL: "After you."\nMARA (dry): "Fine."\nNobody moves.');
    expect(wordsWithLines('He turns. SOL: "After you." They wait.\nMARA: You first.', [after, you], [you, after])).toBe('He turns. MARA: "You first." They wait.\nSOL: "After you."');
    // In the angles of a fight.
    expect(wordsWithLines('Motion: [0-1.4s] Wide shot. MARA: "You first." [1.4-3s] Close-up. SOL: "After you."', [you, after], [after, you])).toBe('Motion: [0-1.4s] Wide shot. SOL: "After you." [1.4-3s] Close-up. MARA: "You first."');
    // The same line said twice, with another between them.
    const twice = [you, after, you];
    expect(wordsWithLines('MARA: "You first."\nSOL: "After you."\nMARA: "You first."', twice, [you, you, after])).toBe('MARA: "You first."\nMARA: "You first."\nSOL: "After you."');
    // Inside sentences only new sentences can do it. Lines the words do not hold have no order there.
    expect(wordsWithLines('Mara says "You first." and Sol says "After you." back.', [you, after], [after, you])).toBeNull();
    expect(wordsWithLines("They face each other.", [you, after], [after, you])).toBe("They face each other.");
    // The lines came in another order than the words have them in, and nobody asked for a change of it.
    expect(wordsWithLines('SOL: "After you."\nMARA: "You first."', [you, after], [you, { who: "Sol", line: "No, you." }])).toBe('SOL: "No, you."\nMARA: "You first."');
  });

  it("changes how a line is said where the script says it", () => {
    const was = { who: "Mara", line: "You first.", delivery: "softly" };
    expect(wordsWithLines('Mara turns.\nMARA (softly): "You first."', [was], [{ ...was, delivery: "shouting" }])).toBe('Mara turns.\nMARA (shouting): "You first."');
    expect(wordsWithLines('Mara turns.\nMARA: "You first."', [was], [{ ...was, delivery: "shouting" }])).toBe('Mara turns.\nMARA: "You first."');
  });

  it("puts a new line beside the one it is said after, or before", () => {
    const you = { who: "Mara", line: "You first." }, after = { who: "Sol", line: "After you." }, out = { who: "Mara", line: "Out." };
    const script = 'They face each other.\nMARA: "You first."\nShe smiles.';
    expect(wordsWithLines(script, [you], [after, you])).toBe('They face each other.\nSOL: "After you."\nMARA: "You first."\nShe smiles.');
    expect(wordsWithLines(script, [you], [you, after, out])).toBe('They face each other.\nMARA: "You first."\nSOL: "After you."\nMARA: "Out."\nShe smiles.');
  });

  it("reads who speaks on a row that begins with what happens", () => {
    const who = (words: string, known: string[] = []) => linesInWords(words, [], known).map((row) => row.who);
    expect(who('Mara points at the door. MARA: "Get out."', ["Mara"])).toEqual(["Mara"]);
    expect(who('Mara points at the door. MARA: "Get out."')).toEqual(["MARA"]);
    expect(who('Mara sits. Dr. Kane: "Out."')).toEqual(["Dr. Kane"]);
    expect(who('DR. KANE: "Out."')).toEqual(["DR. KANE"]);
    expect(who('He turns. The old man: "Out."', ["The old man"])).toEqual(["The old man"]);
    expect(who('RAIN. MARA: "Out."', ["Mara"])).toEqual(["Mara"]);
  });

  it("hears everybody on a row where two people speak one after the other, and writes no line in twice", () => {
    const words = 'He stops. STERLING: "Film me." MARA: "No." His eyes begin to burn.', film = { who: "Sterling", line: "Film me." }, no = { who: "Mara", line: "No." };
    expect(linesInWords(words, [], ["Sterling", "Mara"])).toEqual([film, no]);
    expect(wordsWithLines(words, [film], [film, no])).toBe(words);
    expect(wordsWithLines(words, [film, no], [film, no, no])!.match(/MARA: "No\."/g)).toHaveLength(2);
  });

  it("takes no direction for speech, and an unquoted line only from someone the film knows", () => {
    for (const words of ["WIDE SHOT: the street at dawn, empty and wet.", "CLOSE-UP: her hands on the wheel.", "POV: the road rushing at us.", "INSERT: the ticking watch.", "ANGLE ON: the door."]) expect(linesInWords(words, [], ["Mara"]), words).toEqual([]);
    expect(linesInWords("Sol turns.\nMARA: Out of my kitchen.", [], ["Mara"])).toEqual([{ who: "Mara", line: "Out of my kitchen." }]);
    expect(linesInWords("Sol turns.\nMARA: Out of my kitchen.", [])).toEqual([]);
  });

  it("reads the lines new words set, and keeps how each was said", () => {
    expect(linesInWords('Mara walks in.\nMARA: "Tell me those are the test batch."\nSOL: "No."', [mara])).toEqual([mara, { who: "SOL", line: "No." }]);
    expect(linesInWords('A sign reads "OPEN".', [])).toEqual([]);
    expect(linesOf({ prompt: 'MARA: "Out."', spec: undefined })).toEqual([{ who: "MARA", line: "Out." }]);
    expect(linesOf({ prompt: "Mara leans in.", spec: { sound: { dialogue: [mara] } } })).toEqual([mara]);
  });
});

describe("the lines of a shot whose words a person changed", () => {
  const before = 'Two at the oven.\nMARA: "Tell me those are the test batch."\nSOL: "They are now."';
  const after = (words: string, was = [mara, sol], from = before) => linesAfterWords({ before: from, after: words }, was, ["Mara", "Sol"]);
  it("says a changed line in place of the old one, the way it was said, and never both", () => {
    expect(after(before.replace("Tell me those are the test batch.", "Out of my kitchen."))).toEqual([{ who: "Mara", line: "Out of my kitchen.", delivery: "dry" }, sol]);
    expect(after(before.replace("SOL", "MARA"))).toEqual([mara, { who: "Mara", line: "They are now." }]);
  });
  it("says no line that was taken out of the words, and one that was added", () => {
    expect(after('Two at the oven.\nSOL: "They are now."')).toEqual([sol]);
    expect(after("Two at the oven.")).toEqual([]);
    expect(after(`${before}\nMARA: "Out."`)).toEqual([mara, sol, { who: "Mara", line: "Out." }]);
  });
  it("keeps a line the words never held, whatever else in them changes", () => {
    expect(after("Mara leans in, slowly.", [mara], "Mara leans in.")).toEqual([mara]);
    expect(after('Mara leans in.\nSOL: "No."', [mara], "Mara leans in.")).toEqual([mara, { who: "Sol", line: "No." }]);
  });
  it("keeps a line that follows what happens on its row, when only the place is changed", () => {
    const heron = { who: "Heron", line: "The tortoise cheated.", delivery: "a low, dry croak" }, ivo = { who: "Ivo", line: "He did not!", delivery: "sharp" };
    const cast = ["Narrator", "Ivo", "Heron", "Tortoise", "Hare"], edit = (from: string, to: string, was: typeof heron[]) => linesAfterWords({ before: from, after: to }, was, cast);
    const road = "Exterior, dusty road, day.\nHare stops. Opens with: Wide on a pale road. Motion: [0-1.8s] Full shot, held still: Hare's long feet tear two furrows. [1.8-4s] Close-up, held still: Tortoise goes on chewing, while dust settles on his shell. HERON (V.O.): The tortoise cheated.\nPeople in frame are limited to Tortoise and Hare. Setting: the pond at night.";
    const pond = "Motion: [0-2s] Medium shot, held still: Ivo jerks round on the stool. IVO: He did not! [2-4s] Close-up, held still: Heron does not move. HERON: The tortoise cheated.\nSetting: the pond at night.";
    expect(edit(road, road.replace(" Setting: the pond at night.", ""), [heron])).toEqual([heron]);
    expect(edit(pond, pond.replace("at night", "by day"), [ivo, heron])).toEqual([ivo, heron]);
    expect(edit(pond.replace("HERON:", "Heron:"), pond.replace("HERON:", "Heron:").replace("at night", "by day"), [ivo, heron])).toEqual([ivo, heron]);
    // Changed or taken out where it stands, it is changed or gone.
    expect(edit(road, road.replace("The tortoise cheated.", "The tortoise lied."), [heron])).toEqual([{ ...heron, line: "The tortoise lied." }]);
    expect(edit(pond, pond.replace("He did not!", "He never did!"), [ivo, heron])).toEqual([{ ...ivo, line: "He never did!" }, heron]);
    expect(edit(road, road.replace(" HERON (V.O.): The tortoise cheated.", ""), [heron])).toEqual([]);
  });
  it("takes a name before a colon for a speaker only in capitals", () => {
    expect(linesInWords("Hare stops. Setting: a road. Heron: tall and grey, in the reeds. Light: hard sun.", [], ["Heron", "Hare"])).toEqual([]);
    expect(linesInWords("Hare stops. HERON (V.O.): The tortoise cheated. [2-4s] Close-up: Hare stares. HARE: How?", [], ["Heron", "Hare"])).toEqual([{ who: "Heron", line: "The tortoise cheated." }, { who: "Hare", line: "How?" }]);
  });
  it("puts a changed line where the old one stood between two angles", () => {
    const words = "Motion: [0-2s] Medium shot: Ivo jerks round. IVO: He did not! [2-4s] Close-up: Heron does not move.";
    expect(wordsWithLines(words, [{ who: "Ivo", line: "He did not!" }], [{ who: "Ivo", line: "Never!" }])).toBe(words.replace("He did not!", "Never!"));
  });
  it("keeps a changed line in the angle the old one was said in", () => {
    const angles = [{ sec: 2, size: "wide", camera: "still", action: "They face each other" }, { sec: 1, size: "close", camera: "still", action: "Mara", says: [mara.line] }, { sec: 1, size: "close", camera: "still", action: "Sol", says: [sol.line] }];
    const spec = specWithLines({ angles, sound: { dialogue: [mara, sol], sfx: "oven" } } as never, [mara, sol], [{ who: "Mara", line: "Out." }, sol]);
    expect(spec.angles?.map((angle) => angle.says)).toEqual([undefined, ["Out."], [sol.line]]);
    expect(spec.sound).toEqual({ dialogue: [{ who: "Mara", line: "Out." }, sol], sfx: "oven" });
  });
});

it("a line the action goes on after in its row has its quotation marks, and is all that is read as said", () => {
  const ivo = { who: "Ivo", line: "He did not! Slow and steady." }, heron = { who: "Heron", line: "The tortoise cheated." }, known = ["Ivo", "Heron"];
  const take = "Motion: One unbroken shot. It glides in to the Heron. HERON: The tortoise cheated. The camera swings to Ivo. IVO (sharply): He did not! Slow and steady. His rod slaps the water.";
  const marked = withLinesMarked(take, [heron, ivo]);
  expect(marked).toBe('Motion: One unbroken shot. It glides in to the Heron. HERON: "The tortoise cheated." The camera swings to Ivo. IVO (sharply): "He did not! Slow and steady." His rod slaps the water.');
  expect(linesInWords(marked, [], known)).toEqual([heron, ivo]);
  // One that ends its row, its angle or where the next name begins says so already, and one in quotation marks is left alone.
  for (const words of ["HERON: The tortoise cheated.\nIVO: He did not! Slow and steady.", "HERON: The tortoise cheated. [2-4s] Close-up: Ivo turns. IVO: He did not! Slow and steady.", "HERON: The tortoise cheated. IVO: He did not! Slow and steady.", marked]) expect(withLinesMarked(words, [heron, ivo])).toBe(words);
  // The start of a longer line is not the line.
  expect(withLinesMarked("IVO: Yes I did. He turns.", [{ who: "Ivo", line: "Yes" }])).toBe("IVO: Yes I did. He turns.");
});
