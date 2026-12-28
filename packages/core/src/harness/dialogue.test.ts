import { describe, expect, it } from "vitest";
import { extractDialogue, scriptedLine, shownIn } from "./dialogue.js";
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
  it("reads a line said straight after another on the same row", () => {
    const row = 'He walks out of the dust and stops close to her. STERLING: "Film me." MARA (afraid, steady): "No." His eyes begin to burn.';
    expect(extractDialogue(row)).toEqual([{ who: "STERLING", line: "Film me." }, { who: "MARA", line: "No." }]);
    expect(extractDialogue('A sign reads "OPEN" MARA: “Out.” She turns it round.').map((said) => said.who).sort()).toEqual(["", "MARA"]);
    expect(withoutSpokenLines(row)).toBe("He walks out of the dust and stops close to her. His eyes begin to burn.");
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

describe("who the words of a shot show", () => {
  it("is nobody who is only spoken of, and nobody who is only heard", () => {
    expect(shownIn('Maya lifts the jar and says "Emil will hate this."')).not.toContain("Emil");
    const pool = shownIn("[0-2s] Wide shot: A small green pool. HERON (V.O.): If he lost, the Hare got the pool. [2-4s] Close-up: The Tortoise chews.");
    expect(pool).not.toMatch(/HERON|Hare/); expect(pool).toContain("[2-4s] Close-up: The Tortoise chews."); expect(shownIn("HERON (V.O.): If he lost, the Hare got the pool.\nThe Tortoise chews.")).not.toMatch(/HERON|Hare/);
    for (const label of ["HERON (V.O.)", "HERON (V.O., dry)", "HERON (O.S.)", "HERON (voice-over)", "HERON (off screen)"]) expect(shownIn(`Rain falls. ${label}: He cheated.`), label).not.toContain("HERON");
  });
  it("is whoever speaks in it, by their name and without their words", () => {
    const said = shownIn("[0-3s] Medium shot: Vera stops. VERA (politely): Is that Emil's seat? EMIL: He was just leaving. [3-5s] Wide: they sit.");
    expect(said).toContain("VERA."); expect(said).toContain("EMIL."); expect(said).not.toMatch(/politely|seat|leaving/); expect(said).toContain("[3-5s] Wide: they sit.");
    expect(shownIn('MAYA: "Tell Emil."\nShe leaves.').trim()).toBe("MAYA.\nShe leaves.");
  });
  it("keeps everybody who is there after a line in the same row, whichever way it is set", () => {
    // A shot's words are one row: its scene, the line, then Riff's directions.
    const row = shownIn('Vault corridor, a grid of red lasers. Grim slices a gap. GRIM: "Volt. The door is yours." Lens: 35mm. Opens with: Marella at the far left, Volt waits farther right.');
    expect(row).toContain("Volt waits farther right"); expect(row.match(/Volt/g)).toHaveLength(1);
    expect(shownIn("GRIM: Volt. The door is yours. Opens with: Marella at the far left, Volt waits farther right.").match(/Volt/g)).toHaveLength(1);
    expect(shownIn("The hall. HERON (V.O.): He cheated. Opens with: the Hare on the road. Motion: The Hare runs.")).toContain("the Hare on the road. Motion: The Hare runs.");
    // Where nobody can say where a line ends, whoever comes after it stays.
    expect(shownIn("Maya sits down. MAYA: Hello. Emil turns round.")).toContain("Emil turns round.");
  });
  it("is read as it is where no line is set, in labels that nobody is called, and in a text that is one quotation", () => {
    for (const text of ["Maya dances in the rain.", "CAMERA: follows Mara down the hall.", "Lens: 35mm. Opens with: Mara at the door.", "[0-2s] Close-up, low: Mara runs.", '"Maya dances in the rain"']) expect(shownIn(text)).toBe(text);
  });
  it("is quick on a long text", () => {
    const from = performance.now();
    for (const text of ["MARA: ".repeat(20_000), "A".repeat(100_000), " ".repeat(100_000), "A B ".repeat(25_000), `. ${"MARA ".repeat(20_000)}`]) shownIn(text);
    expect(performance.now() - from).toBeLessThan(2_000);
  });
});
