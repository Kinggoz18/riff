import { describe, expect, it, vi } from "vitest";

vi.mock("@/brand", async () => {
  const { ONLINE } = await import("@riff/core");
  return { deployment: ONLINE, brand: { name: "Riff" }, capabilities: {} };
});

const { modelChoices } = await import("./model-controls");

describe("model lists on the online service", () => {
  it("name no provider, and list each model once, the copy the person can use", () => {
    const image = modelChoices("image", { fal: true, replicate: true }, (value) => (value.startsWith("fal:") ? 1 : 0));
    const labels = image.map((row) => row.label);
    for (const label of labels) expect(label).not.toMatch(/\b(fal|replicate)\b|fal-ai/i);
    expect(new Set(labels).size).toBe(labels.length);
    expect(image.find((row) => row.label === "Qwen Image 3")?.value).toBe("fal:alibaba/qwen-image-3/text-to-image");
    const other = modelChoices("image", { fal: true, replicate: true }, (value) => (value.startsWith("replicate:") ? 1 : 0));
    expect(other.find((row) => row.label === "Qwen Image 3")?.value.startsWith("replicate:")).toBe(true);
  });

  it("keep a model whose copy on the main provider is not offered", () => {
    const main = (value: string) => (value.startsWith("replicate:") ? 1 : 0);
    const offered = (value: string) => value.startsWith("fal:");
    const image = modelChoices("image", { fal: true, replicate: true }, main, null, offered);
    expect(image.find((row) => row.label === "Qwen Image 3")?.value).toBe("fal:alibaba/qwen-image-3/text-to-image");
  });
});
