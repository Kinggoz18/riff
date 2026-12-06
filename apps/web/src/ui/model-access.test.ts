import { describe, expect, it } from "vitest";
import { freeGenerationsLeft, usesFreeGeneration, type FreeGenerations } from "./model-access";

const free = (left: number): FreeGenerations => ({ left, total: 4, models: new Set(["fal:alibaba/qwen-image-3/text-to-image"]), locked: false });

describe("free generations on screen", () => {
  it("counts in plain words", () => {
    expect(freeGenerationsLeft(4)).toBe("4 free generations left");
    expect(freeGenerationsLeft(1)).toBe("1 free generation left");
    expect(freeGenerationsLeft(0)).toBe("No free generations left");
  });
  it("uses one only on a free model, while some are left, where they are offered", () => {
    expect(usesFreeGeneration(free(2), "fal:alibaba/qwen-image-3/text-to-image")).toBe(true);
    expect(usesFreeGeneration(free(2), "fal:fal-ai/nano-banana-pro/edit")).toBe(false);
    expect(usesFreeGeneration(free(0), "fal:alibaba/qwen-image-3/text-to-image")).toBe(false);
    expect(usesFreeGeneration(null, "fal:alibaba/qwen-image-3/text-to-image")).toBe(false);
    expect(usesFreeGeneration(free(2), undefined)).toBe(false);
  });
});
