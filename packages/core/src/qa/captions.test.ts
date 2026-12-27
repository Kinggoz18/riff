import { describe, expect, it } from "vitest";
import type { ShotAngle } from "../harness/spec.js";
import { captionPieces, captionsOf, CAPTION_WORDS, lineTurns } from "./captions.js";

describe("what is said, in captions", () => {
  it("breaks where a sentence ends or pauses, and never leaves the last word alone", () => {
    expect(captionPieces("If he lost, they lost the pool.")).toEqual(["If he lost,", "they lost the pool."]);
    expect(captionPieces("And everybody says the hare fell asleep.")).toEqual(["And everybody says", "the hare fell asleep."]);
    expect(captionPieces("He wanted to win. They needed to.")).toEqual(["He wanted to win.", "They needed to."]);
    expect(captionPieces("There were four of him. The last one was slow.")).toEqual(["There were four of him.", "The last one was slow."]);
    expect(captionPieces("one two  three four five six seven eight")).toEqual(["one two three four", "five six seven eight"]);
    // Before a new thought or a place, even where that is a little less even.
    expect(captionPieces("I use it every single morning and I love it.")).toEqual(["I use it every single morning", "and I love it."]);
    expect(captionPieces("We left the car at the top of the hill.")).toEqual(["We left the car", "at the top of the hill."]);
  });
  it("puts two short sentences together, and one word on its own where that is the line", () => {
    expect(captionPieces("He had to. I was there.")).toEqual(["He had to. I was there."]);
    expect(captionPieces("How?")).toEqual(["How?"]);
    expect(captionPieces("  ")).toEqual([]);
  });
  it("takes no title or initial for the end of a sentence", () => {
    expect(captionPieces("Dr. Kane is in.")).toEqual(["Dr. Kane is in."]);
    expect(captionPieces("Ask for J. R. Mara, she knows him well enough.").join(" ")).toBe("Ask for J. R. Mara, she knows him well enough.");
  });
  it("keeps every word of any line, in order, in captions no longer than a glance", () => {
    const lines = ["Bread is just flour, water, salt and time, and every baker on this street will tell you a different story about which of the four matters.", "No.", "Internationally misrepresented telecommunications infrastructure notwithstanding, everybody unfortunately misunderstood.", "Wait... what did you just say to my mother? Say it again; slowly."];
    for (const line of lines) {
      const pieces = captionPieces(line);
      expect(pieces.join(" "), line).toBe(line);
      for (const piece of pieces) expect(piece.split(" ").length, piece).toBeLessThanOrEqual(CAPTION_WORDS);
      for (const piece of pieces.slice(0, -1)) expect(piece, piece).not.toMatch(/\b(?:the|a|an|of|to|and|every)$/i);
    }
  });
});

describe("when the captions of a clip that speaks for itself are shown", () => {
  const angle = (sec: number, action: string, ...says: string[]): ShotAngle => ({ sec, size: "wide", camera: "still", action, ...(says.length ? { says } : {}) }) as unknown as ShotAngle;
  const mountain = { angles: [angle(2.6, "Hare hauls himself up"), angle(1.8, "A second tortoise pops up"), angle(1.6, "Hare stares", "How?")], dialogue: [{ who: "Hare", line: "How?" }] };
  const hay = { angles: [angle(3.2, "They pass the melon", "There were four of him."), angle(2.8, "He opens his mouth", "The last one was slow.")], dialogue: [{ who: "Heron", line: "There were four of him." }, { who: "Heron", line: "The last one was slow." }] };
  it("shows a line in the angle it is said in, so a reveal is not told before it is seen", () => {
    const turns = lineTurns(mountain, 6000);
    expect(turns).toEqual([[4400, 6000]]);
    const shown = captionsOf(["How?"], [], 6000, turns);
    expect(shown).toHaveLength(1);
    expect(shown[0]!.startMs).toBeGreaterThanOrEqual(4400);
    expect(shown[0]!.endMs).toBeLessThanOrEqual(6000);
  });
  it("gives each line its own angle, however constant the sound under them", () => {
    const turns = lineTurns(hay, 6000), lines = hay.dialogue.map((row) => row.line);
    for (const speech of [[], [[0, 5400], [5600, 6000]]] as Array<Array<[number, number]>>) {
      const shown = captionsOf(lines, speech, 6000, turns);
      expect(shown.map((row) => row.text)).toEqual(lines);
      expect(shown[0]!.endMs).toBeLessThanOrEqual(3200);
      expect(shown[1]!.startMs).toBeGreaterThanOrEqual(3200);
    }
  });
  it("follows the voice itself where one can be told from the other sounds", () => {
    const shown = captionsOf(["How?"], [[4900, 5300]], 6000, lineTurns(mountain, 6000));
    expect(shown).toEqual([{ text: "How?", startMs: 4900, endMs: 5800 }]);
  });
  it("shares what is heard, as before, where nothing says when its lines come", () => {
    expect(captionsOf(["Okay so it is still cold at four pm."], [[200, 1100], [1900, 3300]], 3500).map((row) => row.text)).toEqual(["Okay so it is still cold", "at four pm."]);
    expect(captionsOf(["How?"], [], 4000)).toEqual([{ text: "How?", startMs: 0, endMs: 4000 }]);
  });
  it("shows no two captions at once, and none past the end", () => {
    const talk = { angles: [angle(1, "She turns", "No."), angle(1, "He nods", "Yes."), angle(2, "They laugh", "You always say that, and then you never come.")], dialogue: [{ who: "A", line: "No." }, { who: "B", line: "Yes." }, { who: "A", line: "You always say that, and then you never come." }] };
    const shown = captionsOf(talk.dialogue.map((row) => row.line), [], 4000, lineTurns(talk, 4000));
    for (const [i, row] of shown.entries()) { expect(row.endMs).toBeGreaterThan(row.startMs); expect(row.endMs).toBeLessThanOrEqual(shown[i + 1]?.startMs ?? 4000); }
  });
});
