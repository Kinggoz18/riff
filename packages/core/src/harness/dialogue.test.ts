import { describe, expect, it } from "vitest";
import { extractDialogue } from "./dialogue.js";

describe("dialogue from a script", () => {
  it("reads speaker lines, 'says' lines and bare quotes exactly as written", () => {
    expect(extractDialogue('MARA: "We leave at dawn."\nInes says "Je suis prête."\nA sign reads "OPEN".')).toEqual([
      { who: "MARA", line: "We leave at dawn." }, { who: "Ines", line: "Je suis prête." }, { who: "", line: "OPEN" },
    ]);
  });
  it("keeps every line of a long exchange", () => {
    const lines = ["One.", "Two.", "Three.", "Four.", "Five.", "Six.", "Seven.", "Eight.", "Nine."];
    expect(extractDialogue(lines.map((line, i) => `${i % 2 ? "Jonah" : "Marta"} says "${line}"`).join(" ")).map((row) => row.line)).toEqual(lines);
  });
  it("counts a line once, and finds none in plain action", () => {
    expect(extractDialogue('Mara says "Hi" and waves. "Hi"')).toEqual([{ who: "Mara", line: "Hi" }]);
    expect(extractDialogue("A boat crosses a rainy city.")).toEqual([]);
  });
});

import { withoutSpokenLines } from "./dialogue.js";

describe("pictures leave spoken lines out", () => {
  it("drops speaker lines and quoted speech but keeps quoted signs and the rest of the sentence", () => {
    expect(withoutSpokenLines('Maya holds the phone up and says "I use it every morning." She smiles.')).toBe("Maya holds the phone up and speaks. She smiles.");
    expect(withoutSpokenLines('MAYA: "Hello there."\nShe waves at the camera.')).toBe("She waves at the camera.");
    expect(withoutSpokenLines("Close on the bottle on the counter.")).toBe("Close on the bottle on the counter.");
  });
});
