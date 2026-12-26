import { describe, expect, it } from "vitest";
import { extractDialogue, scriptedLine } from "./dialogue.js";
import { openingOf } from "../planner/angles.js";

describe("dialogue from a script", () => {
  it("reads speaker lines, 'says' lines and bare quotes exactly as written", () => {
    expect(extractDialogue('MARA: "We leave at dawn."\nInes says "Je suis prête."\nA sign reads "OPEN".')).toEqual([
      { who: "MARA", line: "We leave at dawn." }, { who: "Ines", line: "Je suis prête." }, { who: "", line: "OPEN" },
    ]);
  });
  it("knows who speaks where the script says how beside the name, on a row of its own or after the action", () => {
    expect(extractDialogue('YHWACH (in Japanese, deep, cold and regal): "苦しみなき世界だと？"')).toEqual([{ who: "YHWACH", line: "苦しみなき世界だと？" }]);
    expect(extractDialogue('He walks on without breaking stride. MADARA (in Japanese, low, amused): "面白い。" The voice carries on.')).toEqual([{ who: "MADARA", line: "面白い。" }]);
    expect(extractDialogue('A sign (hand-painted) reads: "OPEN"')).toEqual([{ who: "", line: "OPEN" }]);
    expect(scriptedLine('He turns. MADARA (low): "Hm."', "Hm.")).toMatchObject({ name: "MADARA", manner: "low" });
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

describe("a line as a script sets it", () => {
  const LINE = "Leave it alone. That's the whole recipe.";
  const cut = (text: string) => { const set = scriptedLine(text, LINE)!; return [`${text.slice(0, set.at)}|${text.slice(set.at + set.length)}`, set.offScreen, set.manner]; };
  it("is found with quotation marks or without, on its own row, after the action, or under the name", () => {
    expect(cut(`Juno covers the bowl.\nJUNO: ${LINE} Opens with: Juno stands frame-left.`)).toEqual(["Juno covers the bowl.\n| Opens with: Juno stands frame-left.", false, ""]);
    expect(cut(`Juno covers the bowl. JUNO: "${LINE}"`)).toEqual(["Juno covers the bowl. |", false, ""]);
    expect(cut(`Juno covers the bowl.\nJUNO\n(quietly)\n${LINE}`)).toEqual(["Juno covers the bowl.\n|", false, "quietly"]);
    expect(cut(`JUNO (V.O.): ${LINE}`)).toEqual(["|", true, ""]);
    expect(cut(`DR. KANE (CONT'D): “${LINE}”`)).toEqual(["|", false, ""]);
  });
  it("is not found where the words say it in a sentence of their own, or do not have it", () => {
    expect(scriptedLine(`Juno says: "${LINE}"`, LINE)).toBeNull();
    expect(scriptedLine("Juno covers the bowl.", LINE)).toBeNull();
    expect(scriptedLine("CAMERA: low and close.", "")).toBeNull();
  });
  it("leaves the words for a picture, whichever way the script writes it", () => {
    const rest = "Juno covers the bowl.";
    for (const row of [`JUNO: ${LINE}`, `JUNO: "${LINE}"`, `JUNO\n${LINE}`]) expect(withoutSpokenLines(`${rest}\n${row}`, [{ line: LINE }])).toBe(rest);
    expect(withoutSpokenLines('Juno turns   says "Go." The bowl  , and   the lid .')).toBe("Juno turns speaks. The bowl, and the lid.");
  });
  it("is quick on a text that is nearly all spaces or empty rows", () => {
    const from = performance.now();
    for (const text of [" ".repeat(100_000), `Stop. ${" ".repeat(100_000)}`, "\n".repeat(100_000), `Stop.${"\t".repeat(100_000)}x`]) { scriptedLine(text, LINE); withoutSpokenLines(text, [{ line: LINE }]); openingOf(`Opens with: Wide.${text}`, { sec: 1, action: "x" }, { wide: true, people: true }); }
    expect(performance.now() - from).toBeLessThan(2_000);
  });
});
