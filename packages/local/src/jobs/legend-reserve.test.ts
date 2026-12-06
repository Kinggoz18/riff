import { expect, it } from "vitest";
import { hideCastNames, referenceHandles, referenceLegend, type CatalogModel, type ReferenceUse } from "@riff/core";
import { legendReserve } from "./video-api.js";

const face = (who: string): ReferenceUse => ({ source: { type: "asset", id: `${who}-sheet` }, role: "identity", strength: 1, character: who, characterSource: `avatar:${who}` });
const setting = (id: string): ReferenceUse => ({ source: { type: "asset", id }, role: "scene", strength: 0.8 });

it("keeps room for the whole legend two avatars and a setting take, not a fixed 200", () => {
  const model = { id: "m", description: "", schema: null, caps: { referenceImageMax: 8, imageIn: true, imagesIn: true, output: { referenceSettings: null } } } as unknown as CatalogModel;
  const uses = [face("Naruto"), face("Sasuke"), setting("valley-1"), setting("valley-2")];
  const reserve = legendReserve(model, "m", uses, true);
  const legend = referenceLegend(null, uses.map((use, i) => ({ url: `u${i}`, role: use.role, strength: use.strength, ...(use.character ? { character: use.character, characterSource: use.characterSource } : {}) })), "", undefined, "m", true);
  expect(reserve).toBeGreaterThanOrEqual(legend.length);
  expect(legendReserve(model, "m", [], true)).toBe(200);
});

it("counts what the words gain when each name is swapped for its picture's label", () => {
  const model = { id: "m", description: "", schema: null, caps: { referenceImageMax: 8, imageIn: true, imagesIn: true, output: { referenceSettings: null } } } as unknown as CatalogModel;
  const uses = [face("Marella"), face("Grim"), face("Volt")];
  const words = "Volt lands first, Grim rolls out, Marella lands lightly. Then, Volt drops; Grim rolls beside Volt; Marella lands frame-right. Volt left, Grim centre, Marella right.";
  const plain = legendReserve(model, "m", uses, false);
  const withWords = legendReserve(model, "m", uses, false, words);
  // Ten names, each swapped for a label longer than it: the reserve grows by exactly that.
  const swapped = hideCastNames(words, referenceHandles(null, uses.map((use, i) => ({ url: `ref-${i}`, role: use.role, strength: use.strength, character: use.character!, characterSource: use.characterSource! })), "", undefined, "m"), ["Marella", "Grim", "Volt"]);
  expect(swapped.length).toBeGreaterThan(words.length);
  expect(withWords - plain).toBe(swapped.length - words.length);
  // Words that name nobody, or a clip with no pictures of people, add nothing.
  expect(legendReserve(model, "m", uses, false, "A storm sea at night.")).toBe(plain);
  expect(legendReserve(model, "m", [], false, words)).toBe(200);
});
