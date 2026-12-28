import { describe, expect, it } from "vitest";
import { covered, quotedIn, shownIn, withoutSpeech } from "../harness/dialogue.js";
import { hasSomebody } from "./angles.js";
import { knownFromTheSide } from "./faces.js";
import { filmKind, readsAsAd, talksToUs } from "./kind.js";
import { bringsOthers, showsCopies } from "./others.js";
import { openedAnew } from "./part-shot.js";
import { readScript } from "./script.js";
import { oneSpaced } from "./spaces.js";
import { propsInWords } from "./spatial.js";
import { stillWords } from "./still.js";

const CAST = [{ name: "Mara", look: "red-haired woman" }, { name: "Fox", look: "a sly fox" }];
const angle = { sec: 2, size: "medium" as const, camera: "low", action: "Mara stands", faces: ["Mara"] };
const LONG = 8_000, page = (piece: string) => piece.repeat(Math.ceil(LONG / piece.length)).slice(0, LONG);

describe("one space where there are many", () => {
  it("keeps the words and their rows", () => {
    expect(oneSpaced("Mara \t\u00a0 stands  \n\n   by the door. ")).toBe("Mara stands\nby the door. "); expect(oneSpaced("Mara stands.")).toBe("Mara stands.");
  });
});

describe("a page of odd text", () => {
  const texts = { spaces: `(to Mara.${page(" ")}x`, "no-break spaces": `(to Mara.${page("\u00a0")}x`, rows: `(to Mara.${page(" \n")}x`, "opening marks": page("“"), figures: page("1"), "opened brackets": page("(to the ") };
  const rules: Record<string, (text: string) => unknown> = {
    talksToUs, readsAsAd, filmKind: (text) => filmKind({ logline: text }), bringsOthers: (text) => bringsOthers(text, CAST), showsCopies: (text) => showsCopies(text, CAST), knownFromTheSide: (text) => knownFromTheSide(text, ["Mara"], ["Mara", "Fox"]),
    openedAnew: (text) => openedAnew({ prompt: `Opens with: ${text} Motion: ${text}`, angles: [angle] }, ["Mara", "Fox"]), hasSomebody: (text) => hasSomebody({ action: text, camera: "low" }, ["Mara"]), readScript, propsInWords, stillWords, shownIn, covered, quotedIn, withoutSpeech,
  };
  it.each(Object.keys(rules))("holds nobody up: %s", (name) => {
    for (const [kind, text] of Object.entries(texts)) {
      const from = performance.now(); rules[name]!(text);
      // They take a few milliseconds. The ones this is here for took from ten seconds to several minutes.
      expect(performance.now() - from, kind).toBeLessThan(3_000);
    }
  }, 30_000);
  it("reads marks that open and never close as before", () => {
    expect(quotedIn("“One” and “two")).toEqual(["One"]); expect(covered("“One” and “two")).toBe("\u0001\u0001\u0001\u0001\u0001 and “two"); expect(quotedIn('a 27" screen says “Go now”')).toEqual(["Go now"]);
    expect(withoutSpeech("She says “go” and “waits")).toMatch(/^She says\s+and\s+waits$/);
  });
});
