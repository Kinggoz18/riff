import { describe, expect, it } from "vitest";
import type { PlannedShot } from "@riff/core";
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
});
