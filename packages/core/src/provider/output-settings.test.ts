import { expect, it } from "vitest";
import { buildImageInput, emptyImagePayload } from "../jobs/image.js";
import { outputCapabilities, defaultNativeOutput, outputForModel, outputIssue } from "./output-settings.js";
import type { OpenApiSchema } from "./schema.js";
const pick = { provider: "replicate" as const, id: "example/model", version: null };
const schema: OpenApiSchema = { components: { schemas: { Input: { properties: { aspect_ratio: { type: "string", enum: ["16:9", "9:16", "1:1", "4:5"] }, duration: { type: "string", enum: ["4", "6", "8"] }, resolution: { type: "string", enum: ["720p", "1080p"] } } } } } };
it("derives native choices and rejects a duration inside bounds but outside its enum", () => {
 const caps = outputCapabilities(schema, pick, "video");
 expect(caps).toMatchObject({ status: "ready", aspect: { kind: "choices", values: ["16:9", "9:16", "1:1", "4:5"] }, duration: { kind: "choices", values: [4, 6, 8] }, resolutions: ["720p", "1080p"] });
 expect(outputIssue(caps, { aspectRatio: "9:16", resolution: "720p", durationSec: 5 })).toMatchObject({ field: "durationSec" });
 expect(outputIssue(caps, { aspectRatio: "9:16", resolution: "720p", durationSec: 6 })).toBeNull();
});
it("keeps unsupported ratio and native size as explicit field errors", () => {
 const caps = outputCapabilities(schema, pick, "video");
 expect(outputIssue(caps, { aspectRatio: "21:9", resolution: "720p", durationSec: 6 })).toMatchObject({ field: "aspectRatio" });
 expect(outputIssue(caps, { aspectRatio: "1:1", resolution: "480p", durationSec: 6 })).toMatchObject({ field: "resolution" });
});
it("constrains reference mode from existing parsed Veo metadata", () => {
 const caps = outputCapabilities(schema, { ...pick, id: "google/veo-3.1" }, "video");
 expect(outputIssue(caps, { aspectRatio: "9:16", resolution: "720p", durationSec: 6 }, true)).toMatchObject({ field: "durationSec" });
 expect(outputIssue(caps, { aspectRatio: "9:16", resolution: "720p", durationSec: 8 }, true)).toMatchObject({ field: "aspectRatio" });
 expect(outputIssue(caps, { aspectRatio: "16:9", resolution: "720p", durationSec: 8 }, true)).toBeNull();
});
it("does not substitute fixture choices for a missing live schema", () => {
 const caps = outputCapabilities(null, pick, "video");
 expect(caps).toMatchObject({ status: "unavailable" });
 expect(outputIssue(caps, { aspectRatio: "16:9", resolution: "480p", durationSec: 4 })).toMatchObject({ field: "model" });
});
it("accepts 4:5 only through an encodable schema and keeps it in the image input", () => {
 const caps = outputCapabilities(schema, pick, "still");
 expect(outputIssue(caps, { aspectRatio: "4:5", resolution: "720p" })).toBeNull();
 expect(buildImageInput(schema, { ...emptyImagePayload(), prompt: "A portrait", aspectRatio: "4:5", resolution: "720p" }, {})).toMatchObject({ aspect_ratio: "4:5" });
 const locked = outputCapabilities({ components: { schemas: { Input: { properties: { prompt: { type: "string" } } } } } }, pick, "still");
 expect(locked).toMatchObject({ aspect: { kind: "model" }, resolutions: [] });
 expect(outputIssue(locked, { aspectRatio: "4:5", resolution: "model default" })).toMatchObject({ field: "aspectRatio" });
});

it("offers a model's whole documented length range, and Riff's 30 seconds only when the model publishes none", () => {
  const longPick = { provider: "fal" as const, id: "long/video", version: null };
  const long: OpenApiSchema = { components: { schemas: { Input: { properties: { prompt: { type: "string", maxLength: 2500 }, duration: { type: "string", enum: ["5", "10", "60"] } } } } } };
  const longCaps = outputCapabilities(long, longPick, "video");
  expect(longCaps).toMatchObject({ status: "ready", duration: { kind: "choices", values: [5, 10, 60] }, promptMax: 2500, promptFrom: "model" });
  expect(outputIssue(longCaps, { aspectRatio: "16:9", resolution: "model default", durationSec: 60 })?.field).not.toBe("durationSec");
  const silent: OpenApiSchema = { components: { schemas: { Input: { properties: { prompt: { type: "string" }, duration: { type: "number" } } } } } };
  const silentCaps = outputCapabilities(silent, longPick, "video");
  expect(silentCaps).toMatchObject({ status: "ready", duration: { kind: "model" }, promptFrom: "riff" });
  expect(outputIssue(silentCaps, { aspectRatio: "16:9", resolution: "model default", durationSec: 31 })).toMatchObject({ field: "durationSec", message: expect.stringContaining("up to 30 seconds") });
});

it("a form whose model changes keeps its shape where the new model makes it, and takes that model's own size and length", () => {
  const still = (props: Record<string, unknown>) => outputCapabilities({ components: { schemas: { Input: { properties: { prompt: { type: "string" }, ...props } } } } } as OpenApiSchema, pick, "still");
  const tiers = still({ aspect_ratio: { type: "string", enum: ["16:9", "9:16"] }, resolution: { type: "string", enum: ["1K", "2K"] } });
  const wide = still({ aspect_ratio: { type: "string", enum: ["16:9", "21:9"] }, resolution: { type: "string", enum: ["1K"] } });
  const words = still({});
  // The size of the last model is never carried to one that does not list it: that left Let it rip off, asking for a listed size.
  expect(outputForModel(tiers, { aspectRatio: "9:16", resolution: "model default" })).toMatchObject({ aspectRatio: "9:16", resolution: defaultNativeOutput(tiers).resolution });
  expect(outputIssue(tiers, outputForModel(tiers, { aspectRatio: "9:16", resolution: "720p" }))).toBeNull();
  for (const caps of [wide, words]) expect(outputIssue(caps, outputForModel(caps, { aspectRatio: "9:16", resolution: "2K" }))).toBeNull();
  expect(outputForModel(wide, { aspectRatio: "9:16", resolution: "2K" }).aspectRatio).toBe("16:9");
  expect(outputForModel(undefined, { aspectRatio: "9:16", resolution: "2K" })).toEqual(defaultNativeOutput(undefined));
});
