import { expect, it } from "vitest";
import { capabilitiesFromSchema, type CatalogModel, type OpenApiSchema } from "@riff/core";
import { limitsFor } from "./model-limits.js";

const model = (id: string, properties: Record<string, unknown>): CatalogModel => {
  const schema = { components: { schemas: { Input: { properties } } } } as unknown as OpenApiSchema;
  return { id, name: id, description: "", versionId: null, schema, caps: capabilitiesFromSchema(schema, id), rates: {} } as CatalogModel;
};

it("reports which frames a model takes and how many pictures one request makes", () => {
  const video = limitsFor(model("a/video", { prompt: { type: "string", maxLength: 2000 }, start_image: { type: "string" }, end_image: { type: "string" }, duration: { type: "integer", minimum: 5, maximum: 60 } }), "fal:a/video", ["Settings: videoPreview"]);
  expect(video.frames).toEqual({ start: "start_image", end: "end_image" });
  expect(video.prompt).toMatchObject({ used: 2000, from: "schema" });

  const still = limitsFor(model("b/still", { prompt: { type: "string" }, num_images: { type: "integer", minimum: 1, maximum: 4 } }), "fal:b/still", ["Settings: image"]);
  expect(still.frames).toEqual({ start: null, end: null });
  expect(still.images).toEqual({ field: "num_images", max: 4, from: "schema" });

  const plain = limitsFor(model("c/still", { prompt: { type: "string" } }), "fal:c/still", ["Settings: image"]);
  expect(plain.images).toEqual({ field: null, max: 1, from: "fallback" });
  expect(plain.prompt?.from).toBe("fallback");
});
