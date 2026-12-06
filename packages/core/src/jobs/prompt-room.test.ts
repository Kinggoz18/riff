import { describe, expect, it } from "vitest";
import { withReferenceLegend } from "../provider/face.js";
import { buildImageInput, type ImagePayload } from "./image.js";
import type { OpenApiSchema } from "../provider/schema.js";

/**
 * The last step is the only one that knows the whole prompt: the words, Riff's lines and the legend naming each picture.
 * Every step before it sizes its additions by an estimate. In one recorded case: a 4000-character picture model, first pictures
 * of 3470 to 3670 characters before the legend; each remake added its fault line and was refused as too long.
 */
const WORDS = "The presenter stands frame-left at the kitchen counter holding the frosted glass water bottle upright. ".repeat(32).trim();
const FAULT = "The last attempt at this picture went wrong: an object had an impossible structure; give every object its real structure.";
const RULES = [
  FAULT,
  "Exactly 1 person is in this picture, each drawn once: no one else, no second copy of anyone, no twin, and no picture or screen showing them again.",
  "Every object keeps its real structure, as its own reference picture or the words show it: its parts stay on it, in their real places.",
  "Any display surface (a screen, a sign, packaging, a label, a poster) shows no readable content and never a person from this scene.",
  "No lettering, brand names or logos anywhere, unless an attached reference picture itself carries them; then only those, where they are.",
];
const LEGEND = "Image 1: only who this character is: the face, hair, skin tone, build and clothes. Draw them once, in this shot's own pose and place. Image 2: only this object: copy its shape, colour, material and parts as they are, and draw it once.";
const PROMPT = `${WORDS} ${RULES.join(" ")}`;

describe("a prompt and its legend fit the model's own limit", () => {
  it("a remake: Riff's lines go from the least important until it fits; the fault line and the words stay", () => {
    const cap = 4000;
    expect(`${PROMPT}\n\n${LEGEND}`.length).toBeGreaterThan(cap);
    const out = withReferenceLegend(PROMPT, LEGEND, cap, RULES);
    expect(out.length).toBeLessThanOrEqual(cap);
    expect(out.startsWith(WORDS)).toBe(true);
    expect(out).toContain(FAULT);
    expect(out.endsWith(LEGEND)).toBe(true);
    // Only as many lines as needed went, from the end.
    expect(out).not.toContain(RULES[4]!);
    expect(out).toContain(RULES[1]!);
  });

  it("at every limit between the words alone and the whole prompt, it fits and keeps the words, or says why", () => {
    for (let cap = WORDS.length + LEGEND.length + 2; cap <= PROMPT.length + LEGEND.length + 2; cap += 37) {
      const out = withReferenceLegend(PROMPT, LEGEND, cap, RULES);
      expect(out.length).toBeLessThanOrEqual(cap);
      expect(out.startsWith(WORDS)).toBe(true);
      // A line is kept whole or not at all, and a kept line keeps every more important line.
      const kept = RULES.map((line) => out.includes(line));
      expect(kept.indexOf(false) === -1 || kept.slice(kept.indexOf(false)).every((on) => !on)).toBe(true);
    }
  });

  it("words that are too long on their own are still refused, never cut", () => {
    expect(() => withReferenceLegend(PROMPT, LEGEND, WORDS.length, RULES)).toThrow(/too long/);
  });

  it("without lines to drop it behaves as before: fits, or is refused", () => {
    expect(withReferenceLegend("A fox.", LEGEND, 4000)).toBe(`A fox.\n\n${LEGEND}`);
    expect(() => withReferenceLegend(PROMPT, LEGEND, 4000)).toThrow(/too long/);
  });

  it("a picture job's own lines reach the send step", () => {
    const schema = { components: { schemas: { Input: { type: "object", properties: { prompt: { type: "string", maxLength: 4000 }, image_input: { type: "array", items: { type: "string", format: "uri" } } } } } } } as unknown as OpenApiSchema;
    const payload = { prompt: PROMPT, n: 1, aspectRatio: "9:16", resolution: null, references: [], ruleLines: RULES } as unknown as ImagePayload;
    const input = buildImageInput(schema, payload, { slots: [{ url: "https://x/1.png", role: "identity", strength: 1 }, { url: "https://x/2.png", role: "object", strength: 1 }], legend: LEGEND, promptCap: 4000 }) as { prompt: string };
    expect(input.prompt.length).toBeLessThanOrEqual(4000);
    expect(input.prompt).toContain(FAULT);
  });
});
