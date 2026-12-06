import { describe, expect, it } from "vitest";
import { buildVideoInput, emptyVideoPayload } from "../jobs/video.js";
import { fakeFind } from "../provider/fake/catalog.js";
import { decideRoute } from "./decide.js";
import { defaultPolicy } from "./policy.js";

const payload = (model: string, over: Record<string, unknown> = {}) => ({ ...emptyVideoPayload(), prompt: "A boat.", model, ...over });

describe("policy-only pins", () => {
  it("are findable in the fake catalog but never listed, so Settings and Recast do not see them", async () => {
    const { fakeCatalog } = await import("../provider/fake/catalog.js");
    expect(fakeFind("fal", "minimax/h3/reference-to-video")).not.toBeNull();
    expect(fakeFind("fal", "minimax/h3-max/reference-to-video")).not.toBeNull();
    expect(fakeFind("fal", "bytedance/seedance-2.5/reference-to-video")).not.toBeNull();
    expect(fakeCatalog("fal").some((m) => /minimax|seedance-2\.5/.test(m.id))).toBe(false);
  });

  it("H3 Max carries the start frame, an upper-case size and no provider-side rewriting", () => {
    const model = fakeFind("fal", "minimax/h3-max/reference-to-video")!;
    const input = buildVideoInput(model.schema, payload(model.id, { durationSec: 5, resolution: "480P", aspectRatio: "16:9", seed: 3 }), { start: "https://f/start.png", last: "https://f/end.png" }) as Record<string, unknown>;
    expect(input).toMatchObject({ image_url: "https://f/start.png", end_image_url: "https://f/end.png", resolution: "480P", prompt_expansion_mode: "disabled", duration: 5, seed: 3, aspect_ratio: "16:9" });
  });

  it("fal base H3 has no start-frame field and always sends a size", () => {
    const model = fakeFind("fal", "minimax/h3/reference-to-video")!;
    const input = buildVideoInput(model.schema, payload(model.id, { durationSec: 5, resolution: "768P" }), { start: "https://f/start.png", references: ["https://f/a.png"] }) as Record<string, unknown>;
    expect(input.prompt_expansion_mode).toBe("disabled");
    expect(input.resolution).toBe("768P");
    expect(Object.keys(input)).not.toContain("image_url");
    expect(input.reference_image_urls).toEqual(["https://f/a.png"]);
  });

  it("Seedance 2.5 sends no policy field it does not list", () => {
    const model = fakeFind("fal", "bytedance/seedance-2.5/reference-to-video")!;
    const input = buildVideoInput(model.schema, payload(model.id, { durationSec: 5, resolution: "720p" }), {}) as Record<string, unknown>;
    expect(input).not.toHaveProperty("prompt_expansion_mode");
    expect(input.resolution).toBe("720p");
  });

  it("the router estimate adds the charge for references past the free five", () => {
    const base = { faces: false, chained: false, startFrame: false, complexity: 0, durationSec: 5, preference: "economy" as const, override: null, providers: { fal: true, replicate: true }, settingsDraft: "", settingsFinal: "" };
    const none = decideRoute({ ...base, referenceImages: 5 }, defaultPolicy(), { listedUsdPerSec: () => null });
    const seven = decideRoute({ ...base, referenceImages: 7 }, defaultPolicy(), { listedUsdPerSec: () => null });
    expect(none.final?.key).toBe("fal:minimax/h3/reference-to-video");
    expect(seven.estimate.finalUsd).toBeCloseTo((none.estimate.finalUsd ?? 0) + 0.16, 2);
  });
});

import minimaxH3Replicate from "../provider/fixtures/replicate-minimax-h3-openapi.json";
import { parseCatalogModel } from "../provider/models.js";
import { outputCapabilities } from "../provider/output-settings.js";
import type { OpenApiSchema } from "../provider/schema.js";

describe("Replicate minimax/h3 without a latest version", () => {
  // The model record has `latest_version: null`; the published schema rides on the example prediction.
  const record = { owner: "minimax", name: "h3", is_official: true, latest_version: null, default_example: { ran_on: { dereferenced_openapi_schema: minimaxH3Replicate } } };

  it("reads the schema from the example prediction and lists its sizes", () => {
    const model = parseCatalogModel(record)!;
    expect(model.versionId).toBeNull();
    const caps = outputCapabilities(model.schema, { provider: "replicate", id: model.id, version: null }, "video");
    expect(caps.status).toBe("ready");
    if (caps.status === "ready") {
      expect(caps.resolutions).toEqual(["768p", "2k"]);
      expect(caps.aspect.kind).toBe("choices");
    }
  });

  it("sends the aspect as `ratio` and keeps the size's own spelling", () => {
    const model = parseCatalogModel(record)!;
    const input = buildVideoInput(model.schema as OpenApiSchema, payload(model.id, { durationSec: 5, resolution: "768p", aspectRatio: "9:16" }), { start: "https://f/s.png" }) as Record<string, unknown>;
    expect(input).toMatchObject({ ratio: "9:16", resolution: "768P", first_frame_image: "https://f/s.png", duration: 5 });
    expect(input).not.toHaveProperty("aspect_ratio");
  });

  it("still returns no schema when nothing is published", () => {
    expect(parseCatalogModel({ owner: "a", name: "b", latest_version: null })!.schema).toBeNull();
  });
});
