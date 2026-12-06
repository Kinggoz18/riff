import { describe, expect, it } from "vitest";
import { buildImageInput, emptyImagePayload } from "./image.js";
import { buildVideoInput, emptyVideoPayload } from "./video.js";
import { buildRecastVideoInput } from "./recast.js";
import { schemaTakesVisuals, referenceLegend } from "../provider/face.js";
import type { OpenApiSchema } from "../provider/schema.js";
import type { ImageSlot } from "../references/expand.js";

const slots: ImageSlot[] = [
  { url: "style", role: "style", strength: 0.7 },
  { url: "a-front", role: "identity", strength: 1, character: "Ada", characterSource: "avatar:a" },
  { url: "outfit", role: "outfit", strength: 0.4 },
  { url: "b-front", role: "identity", strength: 0.8, character: "Ben", characterSource: "avatar:b" },
  { url: "a-side", role: "identity", strength: 1, character: "Ada", characterSource: "avatar:a" },
];
const schema = (split = false, description = "", maxLength = 4000): OpenApiSchema => ({ components: { schemas: { Input: { properties: {
  prompt: { type: "string", description, maxLength },
  reference_images: { type: "array" }, image_weights: { type: "array" },
  ...(split ? { style_reference_images: { type: "array" } } : {}),
} } } } });
const merged = "Image 1–2: identity of Ada, keep face and features. Image 3: identity of Ben, keep face and features. Image 4: style only, use its look, not its content. Image 5: outfit only.";
const split = "Image 1–2: identity of Ada, keep face and features. Image 3: identity of Ben, keep face and features. Image 4: outfit only. Style Image 1: style only, use its look, not its content.";
const builders = {
  image: (s: OpenApiSchema) => buildImageInput(s, { ...emptyImagePayload(), prompt: "Walk" }, { slots }),
  video: (s: OpenApiSchema) => buildVideoInput(s, { ...emptyVideoPayload(), prompt: "Walk" }, { slots }),
  recast: (s: OpenApiSchema) => buildRecastVideoInput(s, { prompt: "Walk", resolution: "480p", durationSec: 4, slots }),
};

describe.each(Object.entries(builders))("%s reference request JSON", (kind, build) => {
  it("groups characters before style and other roles in one list with an exact legend", () => {
    const got = build(schema()) as { prompt: string; reference_images: string[]; image_weights: number[] };
    expect(got).toMatchObject({ reference_images: ["a-front", "a-side", "b-front", "style", "outfit"], image_weights: [1, 1, 0.8, 0.7, 0.4] });
    expect(got.prompt.startsWith("Walk")).toBe(true);
    expect(got.prompt.endsWith(merged)).toBe(true);
  });
  it("uses split fields without sending a face on the style field", () => {
    const got = build(schema(true)) as { prompt: string; reference_images: string[]; style_reference_images: string[]; image_weights: number[] };
    expect(got).toMatchObject({ reference_images: ["a-front", "a-side", "b-front", "outfit"], style_reference_images: ["style"], image_weights: [1, 1, 0.8, 0.4] });
    expect(got.prompt.startsWith("Walk")).toBe(true);
    expect(got.prompt.endsWith(split)).toBe(true);
  });
  it.each(["@image1", "<image_1>", "image_1"])("uses the schema's %s syntax", syntax => {
    const got = build(schema(false, `Refer to images using ${syntax}.`)) as { prompt: string };
    expect(got.prompt).toContain(`${syntax}–${syntax.replace("1", "2")}: identity of Ada`);
    expect(got.prompt).not.toContain("Image 1");
  });
  it("fails in its own words if the legend cannot fit", () => {
    // Recast has no Camera or Style: it says the direction is too long for its model.
    expect(() => build(schema(false, "", 50))).toThrow(kind === "recast" ? /^The direction is \d+ characters too long for this Recast model\.$/ : "The prompt is too long for Camera and Style.");
  });
});

it("rejects a face when only a style field exists, while allowing a style reference", () => {
  const s: OpenApiSchema = { components: { schemas: { Input: { properties: { prompt: { type: "string" }, style_reference_images: { type: "array" } } } } } };
  expect(schemaTakesVisuals(s, { identity: [slots[1]!] })).toBe(false);
  expect(() => buildImageInput(s, { ...emptyImagePayload(), prompt: "Walk" }, { slots: [slots[1]!] })).toThrow();
  expect(buildImageInput(s, { ...emptyImagePayload(), prompt: "Walk" }, { slots: [slots[0]!] })).toEqual({ prompt: "Walk\n\nStyle Image 1: style only, use its look, not its content.", style_reference_images: ["style"] });
});

it("uses a model description when it defines the reference syntax", () => {
  expect(referenceLegend(schema(), [slots[1]!], "Use @image1 in the prompt")).toBe("@image1: identity of Ada, keep face and features.");
});

it("uses @Element labels for identity when the schema lists elements", () => {
  const kling: OpenApiSchema = {
    components: {
      schemas: {
        Input: {
          properties: {
            prompt: { type: "string", description: "Reference in prompt as @Element1, @Element2 and @Image1." },
            elements: { type: "array" },
            image_urls: { type: "array" },
          },
        },
      },
    },
  };
  expect(referenceLegend(kling, slots)).toBe(
    "@Element1: identity of Ada, keep face and features. @Element2: identity of Ben, keep face and features. @image1: style only, use its look, not its content. @image2: outfit only.",
  );
});

it("keeps an identical frozen HD legend and merged order even when the HD schema offers split fields", () => {
  const draft = buildVideoInput(schema(), { ...emptyVideoPayload(), prompt: "Walk" }, { slots }) as { prompt: string; reference_images: string[] };
  const hd = buildVideoInput(schema(true), { ...emptyVideoPayload(), prompt: draft.prompt, quality: "final", referenceSnapshot: { references: [], prompt: draft.prompt, legend: merged, splitStyle: false } }, { slots });
  expect(hd).toEqual(draft);
});

it("uses neutral character labels for unnamed assets without exposing paths or ids", () => {
  const input = buildImageInput(schema(), { ...emptyImagePayload(), prompt: "Walk" }, { slots: [{ url: "https://files.example/private-id/portrait-filename.png", role: "identity", strength: 1 }] }) as { prompt: string };
  expect(input.prompt).toBe("Walk\n\nImage 1: identity of Character A, keep face and features.");
});
