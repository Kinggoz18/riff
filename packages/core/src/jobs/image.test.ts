import { describe, expect, it } from "vitest";
import { buildImageInput, imageCountMax, imageIdempotencyKey, imageReferenceCap, imageResolution, IMAGE_JOB_TIMEOUT_MS, IMAGE_PAID_TIMEOUT_MS, IMAGE_REFERENCE_FALLBACK_CAP, sheetCount } from "./image.js";
import nano from "../provider/fixtures/fal/public/google__nano-banana-2.1__edit.json";
import type { ImagePayload } from "./image.js";
import type { IncrementalHash } from "../hash.js";
import type { JsonSchema, OpenApiSchema } from "../provider/schema.js";

class SumHash implements IncrementalHash {
  private n = 0;
  update(chunk: Uint8Array): void {
    for (const b of chunk) this.n = (Math.imul(this.n, 33) + b) >>> 0;
  }
  digestHex(): string {
    return this.n.toString(16).padEnd(64, "0");
  }
}

const payload: ImagePayload = {
  prompt: "a paper boat",
  model: "preview",
  useAs: "sheet",
  aspectRatio: "16:9",
  resolution: "1K",
  n: 4,
  references: [{ source: { type: "asset", id: "ast_1" }, role: "identity", strength: 0.8 }],
  projectId: null,
  shotId: null,
  reshoot: null,
  avatarId: null,
  viewLabels: [],
  stylePresetId: null,
  stylePackId: null,
  panelShotIds: [],
  viewAngleId: null,
};

function schema(properties: Record<string, JsonSchema>): OpenApiSchema {
  return { components: { schemas: { Input: { properties } } } };
}

describe("a picture job's time", () => {
  it("leaves room to bring a large picture down and save it twice on a slow connection", () => {
    const picture = 8 * 1024 * 1024, slowBytesPerSec = 64 * 1024;
    expect(IMAGE_JOB_TIMEOUT_MS - IMAGE_PAID_TIMEOUT_MS).toBeGreaterThanOrEqual(((picture * 3) / slowBytesPerSec) * 1000);
  });
});

describe("image input", () => {
  it("image input maps references onto the live schema field", () => {
    const input = buildImageInput(
      schema({
        prompt: { type: "string" },
        image_input: { type: "array" },
        n: { type: "integer", maximum: 4 },
      }),
      payload,
      { references: ["https://files.example/fake/assets/a"] },
    );
    expect(input).toEqual({
      prompt: "a paper boat\n\nImage 1: identity of Character A, keep face and features.",
      n: 4,
      image_input: ["https://files.example/fake/assets/a"],
    });
    expect(input).not.toHaveProperty("b64_json");
    expect(input).not.toHaveProperty("input_references");
  });

  it("sheet requests four when the schema max allows it", () => {
    const open = schema({ n: { type: "integer", maximum: 8 } });
    expect(imageCountMax(open)).toBe(8);
    expect(sheetCount(open)).toBe(4);
  });

  it("avatar view jobs use a stable idempotency key", () => {
    const row: ImagePayload = {
      ...payload,
      avatarId: "avt_1",
      viewLabels: ["Front", "Side"],
    };
    expect(imageIdempotencyKey(row, new SumHash())).toBe("avatar-view:avt_1:Front,Side");
    expect(imageIdempotencyKey({ ...row, reshoot: "job_1" }, new SumHash())).toBe("avatar-view:avt_1:Front,Side:job_1");
  });

  it("style pack preview jobs use a stable idempotency key", () => {
    const row: ImagePayload = { ...payload, stylePackId: "cel" };
    expect(imageIdempotencyKey(row, new SumHash())).toBe("style-pack:cel");
    expect(imageIdempotencyKey({ ...row, reshoot: "job_1" }, new SumHash())).toBe("style-pack:cel:job_1");
  });

  it("array image fields without maxItems use the multi-image fallback", () => {
    expect(imageReferenceCap(10, true, true)).toBe(10);
    expect(imageReferenceCap(null, true, true)).toBe(IMAGE_REFERENCE_FALLBACK_CAP);
    expect(imageReferenceCap(null, true, false)).toBe(1);
    expect(imageReferenceCap(null, false, false)).toBe(0);
  });

  it("sheet is n=1 when the schema max is 1", () => {
    const one = schema({ n: { type: "integer", maximum: 1 } });
    expect(imageCountMax(one)).toBe(1);
    expect(sheetCount(one)).toBe(1);
    const missing = schema({ prompt: { type: "string" } });
    expect(imageCountMax(missing)).toBe(1);
    expect(sheetCount(missing)).toBe(1);
  });

  it("actual public num_images schema maps count and preserves returned-view cardinality", () => {
    const open = nano as OpenApiSchema;
    expect(imageCountMax(open)).toBe(4);
    expect(sheetCount(open)).toBe(4);
    const input = buildImageInput(open, payload, { references: ["https://files.example/fake/assets/a"] });
    expect(input).toMatchObject({
      prompt: "a paper boat\n\nImage 1: identity of Character A, keep face and features.",
      num_images: 4,
      image_urls: ["https://files.example/fake/assets/a"],
    });
    expect(input).not.toHaveProperty("n");
  });

  it("sends style refs and identity weights on distinct fields", () => {
    const input = buildImageInput(
      schema({
        prompt: { type: "string" },
        image_input: { type: "array" },
        style_reference_images: { type: "array" },
        image_weights: { type: "array" },
        n: { type: "integer" },
      }),
      payload,
      {
        slots: [
          { url: "https://files.example/face.png", role: "identity", strength: 0.3 },
          { url: "https://files.example/grade.png", role: "colour", strength: 1 },
        ],
      },
    );
    expect(input).toEqual({
      prompt: "a paper boat\n\nImage 1: identity of Character A, keep face and features. Style Image 1: style only, use its look, not its content.",
      n: 4,
      image_input: ["https://files.example/face.png"],
      style_reference_images: ["https://files.example/grade.png"],
      image_weights: [0.3],
    });
  });

  it("picks the listed full HD size when the person names none", () => {
    expect(imageResolution(schema({ resolution: { type: "string", enum: ["1K", "2K", "4K"] } }))).toBe("2K");
    expect(imageResolution(schema({ resolution: { type: "string", enum: ["0.5K", "1K"] } }))).toBe("1K");
    // A size field with no size tiers keeps its first listed value.
    expect(imageResolution(schema({ size: { type: "string", enum: ["small", "large"] } }))).toBe("small");
    expect(imageResolution(schema({ size: { type: "string", enum: ["2K", "4K", "custom"] } }))).toBe("2K");
  });

  it("maps still size onto listed fields and omits unmatched enums", () => {
    const sized = buildImageInput(
      schema({
        prompt: { type: "string" },
        size: { type: "string", enum: ["1K", "1.5K", "2K", "auto"] },
        aspect_ratio: { type: "string", enum: ["16:9", "9:16", "1:1"] },
        n: { type: "integer" },
      }),
      payload,
      {},
    );
    expect(sized).toMatchObject({ size: "1K", aspect_ratio: "16:9", n: 4 });
    expect(sized).not.toHaveProperty("resolution");
    const omitted = buildImageInput(
      schema({
        prompt: { type: "string" },
        size: { type: "string", enum: ["2K", "4K", "custom"] },
      }),
      payload,
      {},
    );
    expect(omitted).not.toHaveProperty("size");
    const falSize = buildImageInput(
      schema({
        prompt: { type: "string" },
        image_size: { type: "string", enum: ["square_hd", "landscape_16_9", "portrait_16_9"] },
      }),
      payload,
      {},
    );
    expect(falSize).toMatchObject({ image_size: "landscape_16_9" });
  });
});
