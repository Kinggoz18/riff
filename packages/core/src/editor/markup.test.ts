import { describe, expect, it } from "vitest";
import { markupNote, parseMarkup } from "./markup.js";

describe("markup", () => {
  it("keeps arrows and notes in unit space", () => {
    const items = parseMarkup([
      { kind: "arrow", x1: 0.1, y1: 0.2, x2: 0.8, y2: 0.9 },
      { kind: "note", x: 0.4, y: 0.5, text: " Hold the boat " },
      { kind: "note", x: 2, y: -1, text: "" },
    ]);
    expect(items).toEqual([
      { kind: "arrow", x1: 0.1, y1: 0.2, x2: 0.8, y2: 0.9 },
      { kind: "note", x: 0.4, y: 0.5, text: "Hold the boat" },
    ]);
    expect(markupNote(items)).toBe("Hold the boat");
  });
});
