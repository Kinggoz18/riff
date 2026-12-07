import { describe, expect, it } from "vitest";
import type { OpenApiSchema } from "./schema.js";
import { REFERENCE_PICTURES_FALLBACK, referencePictureUse, schemaPictureUse, sendsStyleCover } from "./style-pictures.js";

const schema = (props: Record<string, unknown>) => ({ components: { schemas: { Input: { type: "object", properties: props } } } }) as unknown as OpenApiSchema;
const uri = { type: "string", format: "uri" };
// Each model's own words for its picture fields, as its page lists them.
const klingOmni = schema({
  start_image: { ...uri, description: "First frame image." },
  end_image: { ...uri, description: "Last frame image. Requires start_image." },
  reference_images: { type: "array", items: uri, description: "Reference images for elements, scenes, or styles. Max 7 without video, 4 with video." },
});
const seedance = schema({ image: { ...uri, description: "Input image for image-to-video generation (first frame)." }, reference_images: { type: "array", description: "Reference images (up to 9) for character consistency, style guidance, and scene composition." } });
const seedream = schema({ image_input: { type: "array", description: "Input image(s). In standard mode, 1-10 reference images for image-to-image generation." } });
const nanoBanana = schema({ image_input: { type: "array", description: "Input images to transform or use as reference (supports up to 14 images)" } });
const styleList = schema({ reference_images: { type: "array", description: "Characters and scenes to keep." }, style_reference_images: { type: "array" } });

describe("how a model uses a reference picture", () => {
  it("reads the model's own schema first", () => {
    expect(schemaPictureUse(klingOmni)).toBe("content");
    expect(schemaPictureUse(seedance)).toBe("content");
    expect(schemaPictureUse(styleList)).toBe("style");
    expect(schemaPictureUse(seedream)).toBeNull();
    expect(schemaPictureUse(nanoBanana)).toBeNull();
  });

  it("then the family's playbook, then the named fallback", () => {
    expect(referencePictureUse({ id: "kwaivgi/kling-v3-omni-video", schema: null })).toBe("content");
    expect(referencePictureUse({ id: "fal-ai/kling-video/o3/standard/reference-to-video", schema: schema({ image_urls: { type: "array" } }) })).toBe("content");
    expect(referencePictureUse({ id: "bytedance/seedream-5-pro", schema: seedream })).toBe(REFERENCE_PICTURES_FALLBACK);
    expect(referencePictureUse({ id: "someone/new-model", schema: null })).toBe(REFERENCE_PICTURES_FALLBACK);
    expect(REFERENCE_PICTURES_FALLBACK).toBe("style");
  });

  it("a style cover never goes beside a start picture, and otherwise only to a model that reads pictures as style", () => {
    expect(sendsStyleCover({ id: "kwaivgi/kling-v3-omni-video", schema: klingOmni }, { startsFromPicture: true })).toBe(false);
    expect(sendsStyleCover({ id: "kwaivgi/kling-v3-omni-video", schema: klingOmni }, { startsFromPicture: false })).toBe(false);
    expect(sendsStyleCover({ id: "bytedance/seedream-5-pro", schema: seedream }, { startsFromPicture: true })).toBe(false);
    expect(sendsStyleCover({ id: "bytedance/seedream-5-pro", schema: seedream }, { startsFromPicture: false })).toBe(true);
    expect(sendsStyleCover({ id: "x/split", schema: styleList }, { startsFromPicture: false })).toBe(true);
  });
});
