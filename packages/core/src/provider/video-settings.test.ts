import { describe, expect, it } from "vitest";
import { buildVideoInput, emptyVideoPayload } from "../jobs/video.js";
import { createFakeProvider } from "./fake/adapter.js";
import { capabilitiesFromSchema } from "./schema.js";
import { constrainVideoInput, hasVeoReferenceImages } from "./video-settings.js";

const id = "google/veo-3.1";

describe("Veo fake schema constraints", () => {
  it("lists only supported durations and resolutions", async () => {
    const model = await createFakeProvider({ kind: "replicate" }).getModel(id);
    expect(capabilitiesFromSchema(model.schema).resolutions).toEqual(["720p", "1080p"]);
  });
  it("retains the reference and forces eight seconds at 16:9", async () => {
    const model = await createFakeProvider({ kind: "replicate" }).getModel(id);
    const input = buildVideoInput(model.schema, { ...emptyVideoPayload(), model: id, prompt: "Walk", durationSec: 4, resolution: "720p", aspectRatio: "9:16" }, { slots: [{ url: "https://files.example/face.png", role: "identity", strength: 1 }] });
    expect(input).toMatchObject({ duration: 8, aspect_ratio: "16:9", resolution: "720p", reference_images: ["https://files.example/face.png"] });
  });
  it.each([4, 6, 8])("accepts %s seconds without references", async durationSec => {
    const model = await createFakeProvider({ kind: "replicate" }).getModel(id);
    expect(buildVideoInput(model.schema, { ...emptyVideoPayload(), model: id, prompt: "Walk", durationSec, resolution: "1080p" }, {})).toMatchObject({ duration: durationSec, resolution: "1080p" });
  });
  it.each([{ durationSec: 5, resolution: "720p" }, { durationSec: 4, resolution: "480p" }])("rejects unsupported $durationSec / $resolution before submit", async settings => {
    const model = await createFakeProvider({ kind: "replicate" }).getModel(id);
    expect(() => buildVideoInput(model.schema, { ...emptyVideoPayload(), model: id, prompt: "Walk", ...settings }, {})).toThrow(/Veo accepts/);
  });
  it("counts reference images and ignores a style pack id", () => {
    expect(hasVeoReferenceImages({ stylePresetId: "cel" })).toBe(false);
    expect(hasVeoReferenceImages({ references: [{ source: { type: "asset", id: "face" }, role: "identity", strength: 1 }] })).toBe(true);
    expect(hasVeoReferenceImages({ reference_images: ["https://files.example/face.png"] })).toBe(true);
    expect(constrainVideoInput(id, { duration: 4, resolution: "720p", aspect_ratio: "9:16", stylePresetId: "cel" })).toMatchObject({ duration: 4, aspect_ratio: "9:16" });
    expect(constrainVideoInput(id, { duration: 4, resolution: "720p", aspect_ratio: "9:16", reference_images: ["https://files.example/face.png"] })).toMatchObject({ duration: 8, aspect_ratio: "16:9" });
  });
});

it("resolves referenced allOf resolution enums before selecting and submitting a draft size", async () => {
  const { inputProps, videoLimitsFromSchema, assignVideoResolution, schemaScalar } = await import("./schema.js");
  const schema = { components: { schemas: {
    Input: { properties: { resolution: { allOf: [{ $ref: "#/components/schemas/resolution" }], default: "1080p" } } },
    resolution: { type: "string", enum: ["720p", "1080p"] },
  } } };
  expect(videoLimitsFromSchema(schema).output.resolutions).toEqual(["720p", "1080p"]);
  expect(schemaScalar(inputProps(schema).resolution, "model default")).toBeUndefined();
  const input = {};
  assignVideoResolution(input, schema, "wan-video/wan-2.7-r2v", "model default");
  expect(input).toEqual({ resolution: "720p" });
});

it("maps unsupported or default sizes onto the smallest listed resolution", async () => {
  const { assignVideoResolution } = await import("./schema.js");
  const schema = { components: { schemas: {
    Input: { properties: { resolution: { type: "string", enum: ["720p", "1080p"] } } },
  } } };
  const from480: Record<string, unknown> = {};
  assignVideoResolution(from480, schema, "wan-video/wan-2.7-r2v", "480p");
  expect(from480).toEqual({ resolution: "720p" });
  const fromDefault: Record<string, unknown> = {};
  assignVideoResolution(fromDefault, schema, "wan-video/wan-2.7-r2v", "model default");
  expect(fromDefault).toEqual({ resolution: "720p" });
  const unresolved: Record<string, unknown> = {};
  assignVideoResolution(unresolved, { components: { schemas: {
    Input: { properties: { resolution: { allOf: [{ $ref: "#/components/schemas/missing" }] } } },
  } } }, "wan-video/wan-2.7-r2v", "model default");
  expect(unresolved).toEqual({});
});
