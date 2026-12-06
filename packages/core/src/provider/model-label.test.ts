import { afterEach, describe, expect, it } from "vitest";
import { LOCAL, ONLINE } from "../deployment.js";
import { jobModel, missingKeyLine, modelLabel, modelLabelParts, modelName, recordProviderNames } from "./model-label.js";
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
      missingKeyLine(ONLINE, "fal").message,
      missingKeyLine(ONLINE, "replicate").hint,
    ];
    expect(shown.slice(0, 2)).toEqual(["Qwen Image 3", "Some Model"]);
    expect(shown[2]).toBe("birefnet/v2");
    for (const line of shown) expect(line, line).not.toMatch(NAMES);
    expect(modelLabelParts(ONLINE, { provider: "fal", id: "alibaba/qwen-image-3/edit" }).provider).toBeNull();
  });

  it("words a missing key raised inside a job by the running deployment", () => {
    expect(missingProviderMessage("replicate").message).toBe("No Replicate key is saved.");
    recordProviderNames(ONLINE);
    expect(missingProviderMessage("replicate").message).toBe("This model isn't available right now.");
  });
});
