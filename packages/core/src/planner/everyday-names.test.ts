import { describe, expect, it } from "vitest";
import { emptyMemory, namedCast } from "../harness/memory.js";
import type { ReferenceUse } from "../types.js";
import { readForName, wordsIn } from "./everyday-names.js";
import { castByWords, presence } from "./coherence.js";
import { castEntries, castForShot, hideCastNames } from "./names.js";
import { openingCast } from "./open.js";
import { inPicture, placeOnly, renamed } from "./picture-rules.js";

const CAST = ["Naruse", "Jiro", "Pain"];
const SEEN = new Map([["naruse", "the blond man in the white cloak"], ["jiro", "the big man with long white hair"], ["pain", "the man with orange hair"], ["mark", "the young man in yellow"], ["storm", "the woman with white hair"], ["rose", "the girl in the red coat"]]);
const hide = (text: string, names: readonly string[]) => hideCastNames(text, new Map(), names, [], SEEN);

describe("a name that is an everyday word as well", () => {
  it("is left alone where it is only the word, in what the models are sent", () => {
    expect(hide("Jiro winces in pain and Naruse catches him.", CAST)).toBe("The big man with long white hair winces in pain and the blond man in the white cloak catches him.");
    expect(hide("Pain opens his hand. Jiro screams, pain all over his face.", CAST)).toBe("The man with orange hair opens his hand. The big man with long white hair screams, pain all over his face.");
    expect(hide("Mark gets up without a mark on him, scorch marks across the road.", ["Mark"])).toBe("The young man in yellow gets up without a mark on him, scorch marks across the road.");
    expect(hide("Kai runs into the storm. Storm follows.", ["Kai", "Storm"])).toBe("The first character runs into the storm. The woman with white hair follows.");
  });
  it("is the person wherever it is written as a name", () => {
    expect(hide("PAIN and Pain's hand", CAST)).toBe("The man with orange hair and the man with orange hair's hand");
    expect(hide("A dozen Marks leap at Jiro.", ["Mark", "Jiro"])).toBe("A dozen copies of the young man in yellow leap at the big man with long white hair.");
    // Typed quickly, with no other sign of how its writer sets names, or with an @.
    expect(hide("Make rose dance on the table.", ["Rose"])).toBe("Make the girl in the red coat dance on the table.");
    expect(hide("rose holds a rose", ["Rose"])).toBe("The girl in the red coat holds a rose");
    expect(hide("Make @rose hold a rose in Paris.", ["Rose"])).toBe("Make the girl in the red coat hold a rose in Paris.");
    // A cast that writes it small means it small.
    expect(wordsIn("Then Kai pushes storm aside.")(16, "storm", "storm")).toBe(false);
  });
  it("gives nobody a place in a shot by the word", () => {
    const use = (id: string): ReferenceUse => ({ source: { type: "asset", id }, role: "identity", strength: 1 });
    const cast = castEntries(CAST.map((name) => ({ use: use(name), name })));
    const inShot = (text: string) => castForShot(text, {}, cast).map((row) => row.source.id);
    expect(inShot("Jiro winces in pain and Naruse catches him.")).toEqual(["Naruse", "Jiro"]);
    expect(inShot("Jiro winces. Pain lowers his hand.")).toEqual(["Jiro", "Pain"]);
    const memory = { ...emptyMemory(), cast: CAST.map((name) => ({ name })) } as never;
    expect(namedCast("Jiro winces in pain.", memory)).toEqual(["Jiro"]);
    expect(openingCast({ openState: "Jiro frame-left on one knee, bent over with pain; Naruse running in from frame-right" }, CAST)).toEqual(["Naruse", "Jiro"]);
  });
  it("keeps what a place looks like, and still leaves the person out of it", () => {
    expect(placeOnly("A ruined street, scorch marks on the walls, Mark by the red truck.", ["Mark", "Kai"])).toBe("A ruined street, scorch marks on the walls");
  });
  it("changes nothing for a name that is no word, and nothing by its length", () => {
    for (const text of ["mara runs", "Then mara runs to Paris.", "the baker lifts the tray"]) for (const name of ["Mara", "Baker"]) expect(readForName(text, name)).toBe(text);
    expect(readForName("Jiro winces in pain.", "Pain", CAST)).toBe("Jiro winces in ····.");
  });
});

describe("somebody's look in place of their name", () => {
  const said = (text: string) => hideCastNames(text, new Map(), ["Aiden", "Mara"], [], new Map([["aiden", "the man in glasses"], ["mara", "the red-haired woman"]]));
  it("reads on after a copy, a different one and an epithet", () => {
    expect(said("A second Aiden steps round the well, another Aiden behind him and a third Aiden on the roof.")).toBe("A second man in glasses steps round the well, another man in glasses behind him and a third man in glasses on the roof.");
    expect(said("In every mirror a different Mara runs. The real Mara falls out of the smoke.")).toBe("In every mirror a different red-haired woman runs. The real red-haired woman falls out of the smoke.");
    expect(said("Black Aiden drops between them. Young Mara and Captain Aiden look up.")).toBe("Black man in glasses drops between them. Young red-haired woman and Captain man in glasses look up.");
  });
  it("makes no copy of anybody out of a moment", () => {
    expect(said("For a second Mara freezes. At the last second Aiden ducks, and the second Mara lands he strikes.")).toBe("For a second the red-haired woman freezes. At the last second the man in glasses ducks, and the second the red-haired woman lands he strikes.");
    expect(said("The sword that Mara holds is the one Aiden wants.")).toBe("The sword that the red-haired woman holds is the one the man in glasses wants.");
  });
});

describe("a name that somebody else's holds", () => {
  const TWO = ["Emil", "Young Emil", "Clara", "Little Red"];
  const seen = new Map([["emil", "the white-haired old man"], ["young emil", "the dark-haired man in green"], ["clara", "the woman in the red coat"], ["little red", "the girl in the cape"]]);
  const shot = (prompt: string, cast?: string[]) => ({ prompt, durationSec: 5, ...(cast ? { cast } : {}) }) as never;
  it("puts nobody in a shot by a name longer than theirs", () => {
    const use = (id: string): ReferenceUse => ({ source: { type: "asset", id }, role: "identity", strength: 1 });
    const cast = castEntries(TWO.map((name) => ({ use: use(name), name })));
    const inShot = (text: string) => castForShot(text, {}, cast).map((row) => row.source.id);
    expect(inShot("Clara kisses YOUNG EMIL on the head.")).toEqual(["Young Emil", "Clara"]);
    expect(inShot("Emil looks at the photograph of Young Emil.")).toEqual(["Emil", "Young Emil"]);
    const memory = { ...emptyMemory(), cast: TWO.map((name) => ({ name })) } as never;
    expect(namedCast("Clara kisses Young Emil.", memory)).toEqual(["Young Emil", "Clara"]);
    expect(castByWords(shot("Clara kisses Young Emil.", ["Clara", "Young Emil"]), TWO)).toEqual(["Clara", "Young Emil"]);
    expect(presence(shot("Young Emil's hand closes on the case."), "Emil", TWO)).toBe("none");
    expect(openingCast({ openState: "Clara frame-left bending over Young Emil" }, TWO)).toEqual(["Young Emil", "Clara"]);
    expect(inPicture("Young Emil waits.", "Emil", false, TWO)).toBeNull();
    expect(inPicture("Young Emil waits.", "Young Emil", false, TWO)).toBe("full");
    // The one who is taken out of a picture's words is only that one.
    expect(renamed("Young Emil waits for Emil.", "Emil", "someone out of frame", TWO)).toBe("Young Emil waits for someone out of frame.");
    // A cast of one Emil is him however he is called.
    expect(inShot("Clara waves.")).toEqual(["Clara"]);
    expect(namedCast("Old Emil waves.", memory)).toEqual(["Emil"]);
  });
  it("reads a first word that only says which one is meant as the word it is", () => {
    const say = (text: string) => hideCastNames(text, new Map(), TWO, [], seen);
    expect(say("A young woman sits beside Young Emil. Young people laugh behind them.")).toBe("A young woman sits beside the dark-haired man in green. Young people laugh behind them.");
    expect(say("A little later Little Red knocks. A little bell rings.")).toBe("A little later the girl in the cape knocks. A little bell rings.");
  });
  it("moves nothing in the text and is quick on a long one", () => {
    expect(readForName("Clara and Young Emil.", "Emil", TWO)).toBe("Clara and ··········.");
    expect(readForName("Clara and Young Emil.", "The Emil", ["the Emil", "Clara"])).toBe("Clara and Young Emil.");
    const long = "Young Emil ".repeat(20_000), from = performance.now();
    expect(readForName(long, "Emil", TWO)).toHaveLength(long.length);
    expect(performance.now() - from).toBeLessThan(1_000);
  });
});
