import { describe, expect, it } from "vitest";
import type { PlannedShot } from "@riff/core";
import { captionChunks } from "../../jobs/planner-sound.js";
import { splitLongLines } from "./plan.js";

describe("a line too long for one clip is shared by two", () => {
  const FIRST = "Bread is just flour, water, salt and time, and every baker on this street will tell you a different story about which of the four matters.";
  const SECOND = "They are all wrong, because the time is the part that everyone skips, and it is the only part you can never buy back.";
  const LINE = `${FIRST} ${SECOND}`;
  const shot = (row: string): PlannedShot => ({ prompt: `Juno holds the empty jar.\n${row}`, durationSec: 8, cameraPreset: "static", mood: "", lighting: "", cut: "hard", references: [], dialogue: [{ who: "Juno", line: LINE }] });
  it("each shot has its own half, and neither keeps the whole line in its words, however the script writes it", () => {
    for (const row of [`JUNO: ${LINE}`, `JUNO: "${LINE}"`]) {
      const out = splitLongLines([shot(row)], 12);
      expect(out.length, row).toBeGreaterThan(1);
      expect(out.map((part) => (part.dialogue ?? []).map((said) => said.line).join(" ")).join(" ")).toBe(LINE);
      for (const part of out) expect(part.prompt).toBe("Juno holds the empty jar.");
    }
  });
  it("a long Japanese line is shared the same way, with nothing added between its parts", () => {
    const part = "同じ感覚を、永遠に繰り返す。";
    const line = part.repeat(6);
    const out = splitLongLines([{ ...shot(""), prompt: `Juno holds the empty jar.\nJUNO: "${line}"`, dialogue: [{ who: "Juno", line }] }], 12);
    expect(out.length).toBeGreaterThan(1);
    expect(out.map((row) => row.dialogue![0]!.line).join("")).toBe(line);
  });
  it("a shot cut between angles is parted between them at its own kind's pace, and never said or shown twice", () => {
    // Forty words are eleven seconds the way people talk in their own videos, and sixteen the way a narrator does.
    const words = (n: number, from: number) => `${Array.from({ length: n }, (_v, i) => `word${from + i}`).join(" ")}.`;
    const lines = [words(20, 0), words(20, 20)], run: PlannedShot = { ...shot(""), prompt: "Maya digs out her socks.", durationSec: 13, dialogue: lines.map((line) => ({ who: "Maya", line })), angles: [{ sec: 3, action: "She digs", says: [lines[0]!] }, { sec: 3, action: "Her fingers" }, { sec: 4, action: "She throws", says: [lines[1]!] }, { sec: 3, action: "The drum" }] };
    const timing = { leastSec: 1, pace: 3.5 };
    expect(splitLongLines([run], 15, null, timing)).toEqual([run]);
    const parts = splitLongLines([run], 8, null, timing);
    expect(parts.map((part) => part.angles!.map((angle) => angle.action))).toEqual([["She digs", "Her fingers"], ["She throws", "The drum"]]);
    expect(parts.flatMap((part) => part.dialogue!.map((row) => row.line))).toEqual(lines);
  });
  it("captions show a Japanese line a few words at a time and lose none of it; English ones are as they were", () => {
    const line = "同じ感覚を、永遠に繰り返す。".repeat(8);
    const pieces = captionChunks(line);
    expect(pieces.join("")).toBe(line);
    for (const piece of pieces) expect([...piece].length).toBeLessThanOrEqual(14);
    expect(captionChunks("お前は、オレの予想通りのものしか見せない。だから、同じ過ちを繰り返させた。")).toEqual(["お前は、オレの予想", "通りのものしか", "見せない。", "だから、同じ過ちを", "繰り返させた。"]);
    expect(captionChunks("one two  three four five six seven eight")).toEqual(["one two three four five six", "seven eight"]);
  });
});
