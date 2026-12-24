import { describe, expect, it } from "vitest";
import { speakableParts } from "../jobs/speech.js";
import { shorterLinesPrompt, withShorterLines, type FilmLength } from "../planner/film-length.js";
import { scriptLineSeconds } from "../planner/line-time.js";
import { scriptLines } from "../planner/script.js";
import { speechSeconds } from "../planner/templates.js";
import { joinSpoken, spokenWords, textPieces, wideLetter, wrapLines, writtenLanguage } from "./spoken.js";

const LONG = "お前は、オレの予想通りのものしか見せない。";
const seconds = (line: string) => scriptLineSeconds({ prompt: `MARA: "${line}"`, dialogue: [{ who: "MARA", line }], beats: [] });

describe("a spoken line is timed in the language it is written in", () => {
  it("counts text written with spaces exactly as before", () => {
    for (const line of ["I baked it a whole hour.", "Don't — be late, 47 times!", "  two   spaces ", "Je suis prête.", "너는 내가 예상한 것만", ""]) expect(spokenWords(line), line).toBe(line.trim().split(/\s+/).filter(Boolean).length);
  });
  it("counts Japanese, Chinese and Thai by what they take to say, not as one word", () => {
    // 22 sounds, at 6.5 a second: 3.4 seconds, the time of 12 English words at 3.6 a second.
    expect(spokenWords(LONG)).toBeGreaterThanOrEqual(11);
    expect(spokenWords(LONG)).toBeLessThanOrEqual(14);
    expect(spokenWords("いや。")).toBe(1);
    // A small kana takes no time of its own, and a name in Latin letters is one word.
    expect(spokenWords("きょうきょうきょう")).toBe(3);
    expect(spokenWords("Riffです")).toBe(2);
    expect(spokenWords("你一直在给我看我期待看到的东西。")).toBe(12);
    expect(spokenWords("คุณแสดงให้ฉันเห็นสิ่งที่ฉันคาดหวัง")).toBeGreaterThanOrEqual(7);
  });
  it("gives a shot the time its Japanese line takes", () => {
    expect(seconds(LONG)).toBeGreaterThanOrEqual(4);
    expect(seconds(LONG)).toBeLessThanOrEqual(6);
    expect(speechSeconds([{ line: LONG }])).toBeGreaterThanOrEqual(4);
    expect(seconds("I baked it a whole hour.")).toBe(3);
    expect(scriptLines(`MARA (in Japanese, low): "${LONG}"`)).toEqual([{ who: "MARA", line: LONG }]);
  });
  it("splits a long Japanese line at its own full stops and commas, and puts it back without spaces", () => {
    const line = `${LONG}だから、同じ過ちを繰り返させた。現実を受け入れれば、出られる。`;
    const parts = speakableParts(line, (text) => speechSeconds([{ line: text }]) <= 6);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.join("")).toBe(line);
    for (const part of parts) expect(part).toMatch(/[。、]$/);
  });
  it("asks for shorter Japanese lines in characters, and takes one that is shorter", () => {
    const film = { seconds: [30, 45], shots: [6, 8] } as unknown as FilmLength;
    const shots = [{ durationSec: 9, dialogue: [{ who: "Mara", line: LONG }] }];
    expect(shorterLinesPrompt(shots, [6], film)).toMatch(/1\.0 \(Mara, at most (?:9|10|11) characters\)/);
    expect(withShorterLines(shots, JSON.stringify({ lines: [{ shot: 1, line: 0, text: "予想通りだ。" }] })).changed).toBe(1);
  });
  it("breaks text between words, keeps marks with their word, and leaves no letter out", () => {
    const pieces = textPieces(LONG);
    expect(pieces.map((piece) => piece.text)).toEqual(["お前は、", "オレの", "予想", "通りのものしか", "見せない。"]);
    expect(textPieces("ありがとうございましたのでそれではまた").length).toBeGreaterThan(1);
    expect(pieces.map((piece, i) => (i ? piece.gap : "") + piece.text).join("")).toBe(LONG);
    for (const piece of pieces) expect(piece.text).not.toMatch(/^[。、]/);
    expect(textPieces("two words")).toEqual([{ gap: " ", text: "two" }, { gap: " ", text: "words" }]);
    expect(joinSpoken("One.", "Two.")).toBe("One. Two.");
  });
  it("wraps to a width: a long English word stays whole, Japanese breaks where it must and never starts a line on a mark", () => {
    const upTo = (max: number) => (line: string) => [...line].length <= max;
    expect(wrapLines("a unbreakable word", upTo(6))).toEqual(["a", "unbreakable", "word"]);
    for (const max of [1, 2, 3, 5, 8, 40]) {
      const lines = wrapLines(LONG, upTo(max));
      expect(lines.join("")).toBe(LONG);
      if (max > 1) for (const line of lines) { expect([...line].length).toBeLessThanOrEqual(max); expect(line).not.toMatch(/^[。、]/); }
    }
    expect(wrapLines("", upTo(5))).toEqual([]);
  });
  it("names a language only where its letters do", () => {
    expect(writtenLanguage(LONG)).toBe("Japanese");
    expect(writtenLanguage("너는 내가")).toBe("Korean");
    expect(writtenLanguage("你一直在")).toBe("other");
    expect(writtenLanguage("Shatter, Kyōka.")).toBeNull();
    expect(writtenLanguage("...")).toBeNull();
    expect([wideLetter("あ"), wideLetter("。"), wideLetter("a")]).toEqual([true, true, false]);
  });
});
