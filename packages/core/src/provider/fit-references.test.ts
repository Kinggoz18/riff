import { describe, expect, it } from "vitest";
import { fitReferenceSlots, legacyLegend, referenceLegend, SETTING_USE, type ImageSlot } from "../index.js";

const face = (who: string, view = "face"): ImageSlot => ({ url: `${who}-${view}`, role: "identity", strength: 1, character: who, characterSource: `avatar:${who}` });
const naruto = [face("naruto"), face("naruto", "body")];
const sasuke = [face("sasuke"), face("sasuke", "body")];
const valley = [{ url: "valley-1", role: "scene", strength: 0.8 }, { url: "valley-2", role: "scene", strength: 0.8 }] as ImageSlot[];
const all = [...naruto, ...sasuke, ...valley];
const urls = (slots: ImageSlot[], keep: number[]) => keep.map((i) => slots[i]!.url);

describe("fitting pictures to a model", () => {
  it("sends everything when the model has room", () => {
    expect(urls(all, fitReferenceSlots(all, 8))).toEqual(all.map((s) => s.url));
  });
  it("gives every character its face before anyone gets a second view", () => {
    expect(urls(all, fitReferenceSlots(all, 2))).toEqual(["naruto-face", "sasuke-face"]);
    expect(urls(all, fitReferenceSlots(all, 3))).toEqual(["naruto-face", "naruto-body", "sasuke-face"]);
  });
  it("then full bodies, then one setting picture", () => {
    expect(urls(all, fitReferenceSlots(all, 5))).toEqual(["naruto-face", "naruto-body", "sasuke-face", "sasuke-body", "valley-1"]);
  });
  it("drops a setting picture with people in it before an empty one", () => {
    expect(urls(all, fitReferenceSlots(all, 5, new Set([4])))).toEqual(["naruto-face", "naruto-body", "sasuke-face", "sasuke-body", "valley-2"]);
  });
  it("keeps one style picture ahead of second views", () => {
    const styled = [face("a"), face("a", "body"), { url: "look", role: "style", strength: 1 } as ImageSlot];
    expect(urls(styled, fitReferenceSlots(styled, 2))).toEqual(["a-face", "look"]);
  });
});

describe("setting pictures in the legend", () => {
  it("names them as the place only, and older drafts still match", () => {
    const legend = referenceLegend(null, all, "", undefined, undefined, true);
    expect(legend).toContain(SETTING_USE);
    expect(legacyLegend(legend)).toContain("scene only");
  });
});

describe("prompt limits listed as optional", () => {
  it("reads a maxLength inside anyOf, as Fal lists H3's Scene Intent", async () => {
    const { capabilitiesFromSchema } = await import("../index.js");
    const schema = { components: { schemas: { Input: { properties: {
      prompt: { title: "Scene Intent", anyOf: [{ maxLength: 2000, type: "string" }, { type: "null" }] },
      reference_image_urls: { type: "array", items: { type: "string" }, maxItems: 8 },
    } } } } };
    const caps = capabilitiesFromSchema(schema as never);
    expect(caps.promptMax).toBe(2000);
    expect(caps.referenceImageMax).toBe(8);
  });
});

describe("limits stated only in a field's wording, as the live schemas say them", () => {
  const caps = async (props: Record<string, unknown>) => (await import("../index.js")).capabilitiesFromSchema({ components: { schemas: { Input: { properties: props } } } } as never);
  it("Kling v3 Omni: 2500 characters, 7 pictures, 4 with a clip", async () => {
    const c = await caps({
      prompt: { type: "string", description: "Text prompt for video generation. Supports <<<image_1>>>, <<<video_1>>> template references. Max 2500 characters." },
      reference_images: { type: "array", items: { type: "string" }, description: "Reference images for elements, scenes, or styles. Supports .jpg/.jpeg/.png. Max 7 without video, 4 with video." },
      reference_video: { type: "string", format: "uri", description: "Reference video (.mp4/.mov). Duration 3-10s, resolution 720-2160px per side, max 200MB." },
    });
    expect(c.promptMax).toBe(2500);
    expect(c.referenceImageMax).toBe(7);
    expect(c.output.referenceSettings?.maxReferenceImages).toBe(4);
  });
  it("Seedance 2.0: up to 9 pictures and 3 clips in brackets, never a size", async () => {
    const c = await caps({
      prompt: { type: "string", description: "Text prompt for video generation" },
      reference_images: { type: "array", items: { type: "string" }, description: "Reference images (up to 9) for character consistency, style guidance, and scene composition." },
      reference_videos: { type: "array", items: { type: "string" }, description: "Reference videos (up to 3, total duration max 15s) for motion transfer, style reference, and editing." },
    });
    expect(c.promptMax).toBeNull();
    expect(c.referenceImageMax).toBe(9);
    expect(c.sourceClip.count).toBe(3);
  });
  it("Kling O3: 4 pictures and elements in all when a clip goes too, unknown otherwise", async () => {
    const c = await caps({
      prompt: { anyOf: [{ type: "string", maxLength: 2500 }, { type: "null" }] },
      image_urls: { anyOf: [{ type: "array", items: { type: "string" } }, { type: "null" }], description: "Reference images for style/appearance. Reference in prompt as @Image1, @Image2, etc. Maximum 4 total (elements + reference images) when using video." },
      elements: { anyOf: [{ type: "array", items: { type: "object" } }, { type: "null" }] },
    });
    expect(c.promptMax).toBe(2500);
    expect(c.referenceImageMax).toBeNull();
    expect(c.output.referenceSettings?.maxReferenceImages).toBe(4);
  });
  it("Seedance 2.5: 30 pictures, never the 30 MB size", async () => {
    const c = await caps({ image_urls: { type: "array", items: { type: "string" }, description: "Supported formats: JPG, PNG. Max 30 MB per image. Up to 30 images. Total files across all modalities must not exceed 50." } });
    expect(c.referenceImageMax).toBe(30);
  });
  it("a request over a listed limit stops before the paid call", async () => {
    const { assertInputFits } = await import("../index.js");
    const schema = { components: { schemas: { Input: { properties: { prompt: { anyOf: [{ type: "string", maxLength: 10 }, { type: "null" }] }, reference_image_urls: { anyOf: [{ type: "array", maxItems: 1 }, { type: "null" }] } } } } } };
    expect(() => assertInputFits(schema as never, { prompt: "short" })).not.toThrow();
    expect(() => assertInputFits(schema as never, { prompt: "far too long here" })).toThrow(/takes 10/);
    expect(() => assertInputFits(schema as never, { reference_image_urls: ["a", "b"] })).toThrow(/takes 1/);
  });
});
