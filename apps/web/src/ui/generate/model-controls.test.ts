import { describe, expect, it } from "vitest";
import { ONLINE, modelLabel } from "@riff/core";
import { deployment } from "@/brand";
import { modelChoices } from "./model-controls";
import { optionLabel } from "@/settings/types";

describe("model lists in the free app", () => {
  it("say which provider runs each model, since people pick between their own keys", () => {
    expect(deployment.providerNames).toBe("shown");
    const image = modelChoices("image", { fal: true, replicate: true });
    expect(image.length).toBeGreaterThan(1);
    for (const row of image) expect(row.label, row.value).toMatch(/ · (Fal|Replicate)$/);
    expect(image.find((row) => row.value === "fal:alibaba/qwen-image-3/text-to-image")?.label).toBe("Qwen Image 3 · Fal");
    expect(optionLabel({ provider: "replicate", id: "owner/model", name: "Some Model" } as never)).toBe("Some Model · Replicate");
  });

  it("use the same label as the online service, which leaves the provider out", () => {
    expect(modelLabel(ONLINE, { provider: "fal", id: "alibaba/qwen-image-3/text-to-image" }, "Qwen Image 3")).toBe("Qwen Image 3");
  });
});
