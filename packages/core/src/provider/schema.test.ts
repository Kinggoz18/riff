import { describe, expect, it } from "vitest";
import {
  capabilitiesFromSchema,
  imageCountField,
  inputProps,
  nativeAudioSupported,
  normalizeOpenApi,
  roleMatches,
  rolesFor,
  schemaNumberInput,
  schemaScalar,
  type JsonSchema,
  type OpenApiSchema,
} from "./schema.js";
import wan from "./fixtures/fal/public/alibaba__wan-3.0__reference-to-video.json";
import nano from "./fixtures/fal/public/google__nano-banana-2.1__edit.json";
import depth from "./fixtures/fal/public/fal-ai__depth-anything-video.json";
import lucatacoDepth from "./fixtures/replicate/lucataco__depth-anything-video.json";
import sam from "./fixtures/fal/public/fal-ai__sam-3__video.json";
import demucs from "./fixtures/fal/public/fal-ai__demucs.json";

function wrap(properties: Record<string, JsonSchema>, required: string[] = [], output?: JsonSchema): OpenApiSchema {
  return {
    components: {
      schemas: {
        Input: { type: "object", properties, required },
        Output: output ?? { type: "string" },
      },
    },
  };
}

const uri = { type: "string", format: "uri" } satisfies JsonSchema;

describe("capabilitiesFromSchema", () => {
  it("planner is text in and text out", () => {
    const caps = capabilitiesFromSchema(wrap({ prompt: { type: "string" }, image: uri }, ["prompt"], { type: "string" }));
    expect(roleMatches("planner", caps)).toBe(true);
    expect(roleMatches("qaVision", caps)).toBe(true);
    expect(roleMatches("videoFinal", caps)).toBe(false);
  });

  it("fal reference stills and videos count as image and video in", () => {
    const caps = capabilitiesFromSchema(
      wrap(
        {
          prompt: { type: "string" },
          image_urls: { type: "array", items: uri, maxItems: 9 },
          reference_image_urls: { type: "array", items: uri, maxItems: 10 },
          reference_video_urls: { type: "array", items: uri, maxItems: 5 },
          resolution: { type: "string", enum: ["480p", "720p"] },
          duration: { type: "integer", minimum: 4, maximum: 15 },
        },
        ["prompt"],
        uri,
      ),
    );
    expect(caps.imagesIn).toBe(true);
    expect(caps.videoIn).toBe(true);
    expect(caps.referenceImageMax).toBe(10);
    expect(roleMatches("videoPreview", caps)).toBe(true);
  });

  it("media counts as image and video in", () => {
    const caps = capabilitiesFromSchema(wrap({ prompt: { type: "string" }, media: uri }, ["prompt"], { type: "string" }));
    expect(caps.imageIn).toBe(true);
    expect(caps.videoIn).toBe(true);
    expect(roleMatches("qaVision", caps)).toBe(true);
    expect(roleMatches("planner", caps)).toBe(true);
  });

  it("qa vision needs images plus text out", () => {
    const caps = capabilitiesFromSchema(
      wrap({ prompt: { type: "string" }, images: { type: "array", items: uri, maxItems: 10 }, videos: { type: "array", items: uri, maxItems: 10 } }, ["prompt"], {
        type: "array",
        items: { type: "string" },
      }),
    );
    expect(roleMatches("qaVision", caps)).toBe(true);
    expect(roleMatches("describe", caps)).toBe(true);
    expect(caps.referenceImageMax).toBe(10);
  });

  it("reads reference max from array descriptions when maxItems is omitted", () => {
    const seedream = capabilitiesFromSchema(
      wrap(
        {
          prompt: { type: "string" },
          image_input: {
            type: "array",
            items: uri,
            description: "Input image(s). In standard mode, 1-10 reference images for image-to-image generation.",
          },
        },
        ["prompt"],
        uri,
      ),
    );
    expect(seedream.imagesIn).toBe(true);
    expect(seedream.referenceImageMax).toBe(10);
    const listed = capabilitiesFromSchema(
      wrap(
        {
          prompt: { type: "string" },
          image_input: {
            type: "array",
            items: uri,
            description: "Input image(s) for image-to-image generation. List of 1-14 images for single or multi-reference generation.",
          },
        },
        ["prompt"],
        uri,
      ),
    );
    expect(listed.referenceImageMax).toBe(14);
    const falQwen = capabilitiesFromSchema(
      wrap(
        {
          prompt: { type: "string" },
          image_urls: { type: "array", items: uri, description: "Reference images for editing (1-3 images required)." },
        },
        ["prompt"],
        uri,
      ),
    );
    expect(falQwen.referenceImageMax).toBe(3);
  });

  it("image role from uri output without video", () => {
    const caps = capabilitiesFromSchema(
      wrap(
        {
          prompt: { type: "string" },
          image_input: { type: "array", items: uri, maxItems: 14 },
          n: { type: "integer", maximum: 4 },
          resolution: { type: "string", enum: ["1K", "2K", "4K"] },
        },
        ["prompt"],
        uri,
      ),
    );
    expect(roleMatches("image", caps)).toBe(true);
    expect(roleMatches("imageEdit", caps)).toBe(true);
    expect(roleMatches("videoPreview", caps)).toBe(false);
    expect(caps.imageCountMax).toBe(4);
    expect(caps.referenceImageMax).toBe(14);
  });

  it("reads prompt maxLength as promptMax", () => {
    const capped = capabilitiesFromSchema(wrap({ prompt: { type: "string", maxLength: 800 } }, ["prompt"]));
    expect(capped.promptMax).toBe(800);
    const open = capabilitiesFromSchema(wrap({ prompt: { type: "string" } }, ["prompt"]));
    expect(open.promptMax).toBeNull();
  });

  it("video preview from duration and resolution", () => {
    const caps = capabilitiesFromSchema(
      wrap(
        {
          prompt: { type: "string" },
          image: uri,
          resolution: { type: "string", enum: ["480p", "720p", "1080p"] },
          duration: { type: "integer", minimum: 2, maximum: 30 },
        },
        ["prompt"],
        uri,
      ),
    );
    expect(roleMatches("videoPreview", caps)).toBe(true);
    expect(caps.resolutions).toEqual(["480p", "720p", "1080p"]);
    expect(caps.durationMin).toBe(2);
    expect(caps.durationMax).toBe(30);
  });

  it("duration bounds and input type follow string enums", () => {
    const duration = { type: "string", enum: ["auto", "4", "5", "6", "8"] } satisfies JsonSchema;
    const caps = capabilitiesFromSchema(wrap({ prompt: { type: "string" }, duration, image_urls: { type: "array", items: uri } }, ["prompt"], uri));
    expect(caps.durationMin).toBe(4);
    expect(caps.durationMax).toBe(8);
    expect(schemaNumberInput(duration, 4)).toBe("4");
    expect(schemaNumberInput({ type: "integer", minimum: 2, maximum: 30 }, 5)).toBe(5);
  });

  it("coerces live pin scalars onto listed types and omits unmatched enums", () => {
    expect(schemaScalar({ type: "string", enum: ["auto", "4", "5", "6"] }, 4)).toBe("4");
    expect(schemaScalar({ type: "integer", minimum: -1, maximum: 15 }, 4)).toBe(4);
    expect(schemaScalar({ type: "integer", enum: [4, 6, 8] }, 5)).toBe(4);
    expect(schemaScalar({ type: "string", enum: ["FHD", "2k", "4k"] }, "1080p")).toBe("FHD");
    expect(schemaScalar({ type: "string", enum: ["720p", "1080p"] }, "1080p")).toBe("1080p");
    expect(schemaScalar({ type: "string", enum: ["1K", "2K", "4K"] }, "1K")).toBe("1K");
    expect(schemaScalar({ type: "string", enum: ["2K", "4K", "custom"] }, "1K")).toBeUndefined();
    expect(
      schemaScalar(
        { type: "string", enum: ["square_hd", "square", "landscape_16_9", "portrait_16_9"] },
        "16:9",
      ),
    ).toBe("landscape_16_9");
    expect(schemaScalar({ anyOf: [{ type: "integer" }, { type: "null" }] }, 4)).toBe(4);
    expect(schemaScalar({ type: "boolean" }, true)).toBe(true);
  });

  it("face reference plus reference video", () => {
    const caps = capabilitiesFromSchema(
      wrap(
        {
          video: { ...uri, description: "Source RGB video" },
          images: { type: "array", items: uri, minItems: 1, maxItems: 3, description: "Identity reference image(s)" },
          resolution: { type: "string", enum: ["720p", "1080p"] },
        },
        ["video", "images"],
        uri,
      ),
    );
    expect(caps.acceptsReferenceVideo).toBe(true);
    expect(caps.imagesIn).toBe(true);
    expect(roleMatches("videoFinal", caps)).toBe(true);
  });

  it("depth from video plus depth fields and no prompt", () => {
    const caps = capabilitiesFromSchema(wrap({ video: uri, max_res: { type: "integer" }, process_length: { type: "integer" } }, ["video"], uri));
    expect(roleMatches("depth", caps)).toBe(true);
    expect(roleMatches("videoPreview", caps)).toBe(false);
    const encoder = capabilitiesFromSchema(wrap({ video: uri, encoder: { type: "string", enum: ["vits", "vitb", "vitl"] } }, ["video"], uri));
    expect(roleMatches("depth", encoder)).toBe(true);
    expect(roleMatches("videoPreview", encoder)).toBe(false);
    expect(roleMatches("depth", capabilitiesFromSchema(lucatacoDepth as OpenApiSchema))).toBe(true);
  });

  it("segment from click coordinates", () => {
    const caps = capabilitiesFromSchema(
      wrap({ input_video: uri, click_coordinates: { type: "string" }, mask_type: { type: "string", enum: ["binary"] } }, ["input_video", "click_coordinates"], uri),
    );
    expect(roleMatches("segment", caps)).toBe(true);
  });

  it("segment from a text prompt on video", () => {
    const caps = capabilitiesFromSchema(
      wrap(
        {
          video_url: uri,
          prompt: { type: "string", description: "Text prompt for segmentation. Use commas to track multiple objects" },
          point_prompts: { type: "array" },
          apply_mask: { type: "boolean" },
        },
        ["video_url"],
        uri,
      ),
    );
    expect(roleMatches("segment", caps)).toBe(true);
    expect(roleMatches("videoFinal", caps)).toBe(false);
    expect(caps.segmentPrompt).toBe(true);
  });

  // The pinned sound models declare their output only as a link, as their own pages do; their fields say it is a sound.
  it("speech: words in, voice fields, a link out", () => {
    const caps = capabilitiesFromSchema(wrap({ text: { type: "string" }, voice_id: { type: "string" }, sample_rate: { type: "integer" }, audio_format: { type: "string", enum: ["mp3", "wav"] } }, ["text"], uri));
    expect(roleMatches("speech", caps)).toBe(true);
    expect(roleMatches("image", caps)).toBe(false);
  });

  it("lip sync: a clip and a sound in, a clip out", () => {
    const caps = capabilitiesFromSchema(wrap({ video: uri, audio: uri, sync_mode: { type: "string", enum: ["loop", "cut_off"] } }, ["video", "audio"], uri));
    expect(roleMatches("lipSync", caps)).toBe(true);
    expect(caps.videoOut).toBe(true);
  });

  it("sound effects: a clip in and a prompt that describes a sound, a link out", () => {
    const caps = capabilitiesFromSchema(wrap({ video: uri, image: uri, prompt: { type: "string", description: "Text prompt for generated audio" }, duration: { type: "number" }, negative_prompt: { type: "string", description: "Negative prompt to avoid certain sounds" } }, ["video"], uri));
    expect(roleMatches("sfx", caps)).toBe(true);
    expect(roleMatches("videoPreview", caps)).toBe(false);
    expect(roleMatches("videoEdit", caps)).toBe(false);
  });

  it("a clip model stays a clip model when its prompt mentions sound", () => {
    const edit = capabilitiesFromSchema(wrap({ video: uri, prompt: { type: "string", description: "Describe the change to the clip" }, duration: { type: "number" } }, ["prompt", "video"], uri));
    expect(roleMatches("videoEdit", edit)).toBe(true);
    expect(roleMatches("sfx", edit)).toBe(false);
    const talking = capabilitiesFromSchema(wrap({ prompt: { type: "string", description: "The scene, its dialogue and its sound" }, image: uri, video: uri, generate_audio: { type: "boolean" }, duration: { type: "number" } }, ["prompt"], uri));
    expect(roleMatches("videoFinal", talking)).toBe(true);
    expect(roleMatches("sfx", talking)).toBe(false);
  });

  it("stem split from audio plus stem", () => {
    const caps = capabilitiesFromSchema(wrap({ audio: uri, stem: { type: "string" } }, ["audio"], uri));
    expect(roleMatches("stemSplit", caps)).toBe(true);
  });

  it("schema with generate_audio reports native audio", () => {
    const withFlag = wrap({ prompt: { type: "string" }, generate_audio: { type: "boolean" }, duration: { type: "number" } }, ["prompt"], uri);
    const missing = wrap({ prompt: { type: "string" }, duration: { type: "number" } }, ["prompt"], uri);
    const audioUri = wrap({ audio: uri, stem: { type: "string" } }, ["audio"], uri);
    expect(nativeAudioSupported(withFlag)).toBe(true);
    expect(capabilitiesFromSchema(withFlag).nativeAudio).toBe(true);
    expect(nativeAudioSupported(missing)).toBe(false);
    expect(capabilitiesFromSchema(missing).nativeAudio).toBe(false);
    expect(nativeAudioSupported(audioUri)).toBe(false);
  });

  it("upscale from target resolution without prompt", () => {
    const caps = capabilitiesFromSchema(
      wrap({ video: uri, target_resolution: { type: "string", enum: ["720p", "1080p", "4k"] } }, ["video"], uri),
    );
    expect(roleMatches("upscale", caps)).toBe(true);
    expect(roleMatches("videoFinal", caps)).toBe(false);
  });

  it("reads duration bounds inside anyOf", () => {
    const caps = capabilitiesFromSchema(
      wrap(
        {
          prompt: { type: "string" },
          duration: {
            anyOf: [{ type: "integer", minimum: 2, maximum: 30 }, { type: "null" }],
          },
          resolution: { type: "string", enum: ["480p"] },
        },
        ["prompt"],
        uri,
      ),
    );
    expect(caps.durationMin).toBe(2);
    expect(caps.durationMax).toBe(30);
  });
});

describe("public named Input/Output schemas", () => {
  it("resolve requestBody/response refs before role matching", () => {
    const docs: Array<{ raw: unknown; roles: string[]; extra?: (caps: ReturnType<typeof capabilitiesFromSchema>) => void }> = [
      { raw: wan, roles: ["videoPreview", "videoFinal"], extra: (caps) => {
        expect(caps.durationMin).toBe(2);
        expect(caps.durationMax).toBe(30);
        // The prompt limit sits inside anyOf; the live schema's 20,000 is read, not the 4,000 fallback.
        expect(caps.promptMax).toBe(20000);
      } },
      { raw: nano, roles: ["image", "imageEdit"], extra: (caps) => {
        expect(caps.imageCountMax).toBe(4);
        expect(caps.imagesIn).toBe(true);
        expect(caps.referenceImageMax).toBeNull();
        expect(imageCountField(inputProps(nano as OpenApiSchema)).key).toBe("num_images");
      } },
      { raw: depth, roles: ["depth"] },
      { raw: sam, roles: ["segment"] },
      { raw: demucs, roles: ["stemSplit"] },
    ];
    for (const row of docs) {
      const schema = row.raw as OpenApiSchema;
      expect(schema.components?.schemas?.Input).toBeUndefined();
      const normalized = normalizeOpenApi(schema);
      expect(normalized.components?.schemas?.Input).toBeTruthy();
      expect(normalized.components?.schemas?.Output).toBeTruthy();
      const caps = capabilitiesFromSchema(schema);
      const roles = rolesFor(caps);
      for (const role of row.roles) expect(roles).toContain(role);
      row.extra?.(caps);
    }
  });
});
