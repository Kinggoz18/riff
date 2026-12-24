import { afterEach, describe, expect, it } from "vitest";
import { LOCAL, ONLINE } from "../deployment.js";
import { shortModelName } from "./real-faces.js";
import { jobModel, missingKeyLine, modelLabel, modelLabelParts, modelName, recordProviderNames, runningProviderNames } from "./model-label.js";
import { recastModelName, recastUsesLine } from "../jobs/recast-models.js";
import { RECAST_ONLY_MODELS } from "../jobs/recast-ids.js";
import { presetByPick, providerPresets } from "./presets.js";
import { missingProviderMessage } from "../router/role.js";

const NAMES = /\b(fal|replicate)\b|fal\.ai|fal-ai/i;

describe("a model's name on screen", () => {
  afterEach(() => recordProviderNames(LOCAL));

  it("names the provider in the free app, where people pick between their own keys", () => {
    expect(modelLabel(LOCAL, { provider: "fal", id: "alibaba/qwen-image-3/text-to-image" })).toBe("Qwen Image 3 · Fal");
    expect(modelLabel(LOCAL, { provider: "replicate", id: "owner/some-model" }, "Some Model")).toBe("Some Model · Replicate");
    expect(modelLabelParts(LOCAL, { provider: "fal", id: "alibaba/qwen-image-3/edit" })).toEqual({ name: "Qwen Image 3", provider: "Fal" });
    expect(jobModel(LOCAL, "fal-ai/birefnet/v2")).toBe("fal-ai/birefnet/v2");
    expect(missingKeyLine(LOCAL, "fal").message).toBe("No Fal key is saved.");
  });

  it("never names one online: not in a label, a job's model, an unlisted id, or a missing key", () => {
    const shown = [
      modelLabel(ONLINE, { provider: "fal", id: "alibaba/qwen-image-3/text-to-image" }),
      modelLabel(ONLINE, { provider: "replicate", id: "owner/some-model" }, "Some Model"),
      modelName(ONLINE, { provider: "fal", id: "fal-ai/birefnet/v2" }),
      jobModel(ONLINE, "fal-ai/kling-video/o3/pro/video-to-video/edit"),
      jobModel(ONLINE, "alibaba/qwen-image-3/edit"),
      jobModel(ONLINE, "fal:alibaba/wan-3.0/reference-to-video"),
      jobModel(ONLINE, "fal:fal-ai/birefnet/v2"),
      jobModel(ONLINE, "replicate:owner/some-model"),
      missingKeyLine(ONLINE, "fal").message,
      missingKeyLine(ONLINE, "replicate").hint,
    ];
    expect(shown.slice(0, 2)).toEqual(["Qwen Image 3", "Some Model"]);
    expect(shown[2]).toBe("birefnet/v2");
    expect(shown[6]).toBe("birefnet/v2");
    for (const line of shown) expect(line, line).not.toMatch(NAMES);
    expect(modelLabelParts(ONLINE, { provider: "fal", id: "alibaba/qwen-image-3/edit" }).provider).toBeNull();
  });

  it("words a missing key raised inside a job by the running deployment", () => {
    expect(missingProviderMessage("replicate").message).toBe("No Replicate key is saved.");
    recordProviderNames(ONLINE);
    expect(missingProviderMessage("replicate").message).toBe("This model isn't available right now.");
  });

  it("words a routing error raised inside a Recast job by the running deployment", () => {
    expect(shortModelName("minimax/h3-max/recast")).toBe("h3-max / recast");
    expect(shortModelName("fal-ai/kling-video/o3/pro/video-to-video/edit")).toBe("Kling O3");
    recordProviderNames(ONLINE);
    expect(shortModelName("minimax/h3-max/recast")).toBe("Recast");
    expect(shortModelName("fal-ai/kling-video/o3/pro/video-to-video/edit")).toBe("Recast");
    expect(shortModelName("fal-ai/kling-video/o3/pro/reference-to-video")).toBe("Kling O3");
  });

  it("says a model in an error raised inside a job by its name online, never by a part of its id", () => {
    expect(shortModelName("topazlabs/video-upscale")).toBe("topazlabs / video-upscale");
    recordProviderNames(ONLINE);
    expect(shortModelName("topazlabs/video-upscale")).toBe("Topaz Video Upscale"); expect(shortModelName("topazlabs/video-upscale", "The upscaler")).toBe("The upscaler");
    for (const pin of providerPresets()) { const said = shortModelName(pin.id); expect(said, pin.id).not.toMatch(NAMES); expect(said, pin.id).not.toMatch(/\//); }
  });

  it("calls Recast just Recast online, naming no model underneath, and keeps the free app's model names", () => {
    const oneStep = { provider: "fal" as const, id: "minimax/h3-max/recast" };
    const lines = [
      jobModel(ONLINE, oneStep.id),
      modelName(ONLINE, oneStep),
      modelLabel(ONLINE, oneStep),
      recastModelName(ONLINE, oneStep),
      `${recastUsesLine(ONLINE, oneStep)}Change the cast stills or the direction before another take.`,
    ];
    expect(lines.slice(0, 4)).toEqual(["Recast", "Recast", "Recast", "Recast"]);
    expect(lines[4]).toBe("Change the cast stills or the direction before another take.");
    for (const line of lines) expect(line, line).not.toMatch(/h3|minimax|hailuo|kling|omni/i);
    // Only models no screen lists are renamed: a model Create runs keeps its name.
    for (const id of RECAST_ONLY_MODELS) for (const role of ["videoPreview", "videoFinal"] as const) expect(presetByPick(role, "fal", id), id).toBeUndefined();
    // A listed model Recast also runs keeps its own name, since Create runs it too.
    expect(jobModel(ONLINE, "kwaivgi/kling-v3-omni-video")).toBe("Kling 3 Omni");
    // The free app names the model, as before.
    expect(jobModel(LOCAL, oneStep.id)).toBe("minimax/h3-max/recast");
    expect(recastUsesLine(LOCAL, { provider: "replicate", id: "kwaivgi/kling-v3-omni-video" })).toBe("Recast uses Kling Omni. ");
    expect(recastModelName(LOCAL, oneStep)).toBe("the one-step recast");
    // Errors raised inside a job follow the running deployment.
    recordProviderNames(ONLINE);
    expect(recastUsesLine(runningProviderNames(), oneStep)).toBe("");
    recordProviderNames(LOCAL);
  });
});
