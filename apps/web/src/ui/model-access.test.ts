import { describe, expect, it } from "vitest";
import { freeAtSize, freeGenerationsLeft, usesFreeGeneration, type FreeGenerations } from "./model-access";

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

describe("free pictures are made at the default size", () => {
  const banana = (left: number): FreeGenerations => ({ left, total: 4, models: new Set(["fal:google/nano-banana-2.1/edit", "replicate:google/nano-banana-2.1"]), locked: false });
  const noCredit = { allowed: new Set(["fal:google/nano-banana-2.1/edit"]), freeLeft: 3 };
  const sizes = ["1K", "2K", "4K"];
  it("uses a free generation at the default size or smaller, on either provider's free model", () => {
    for (const pick of ["fal:google/nano-banana-2.1/edit", "replicate:google/nano-banana-2.1"]) {
      expect(freeAtSize(banana(3), noCredit, pick, sizes, "2K")).toEqual({ freeLeft: 3, upTo: "2K", locked: true, needsCredit: false });
      expect(freeAtSize(banana(3), noCredit, pick, sizes, "1K").freeLeft).toBe(3);
    }
  });
  it("a larger size is paid from credit, and needs credit when there is none", () => {
    // With credit: the price line shows the price, nothing is locked.
    expect(freeAtSize(banana(3), null, "fal:google/nano-banana-2.1/edit", sizes, "4K")).toEqual({ freeLeft: null, upTo: "2K", locked: false, needsCredit: false });
    // Without: the line asks for credit instead.
    expect(freeAtSize(banana(3), noCredit, "fal:google/nano-banana-2.1/edit", sizes, "4K")).toEqual({ freeLeft: null, upTo: "2K", locked: true, needsCredit: true });
  });
  it("marks nothing on a model that is not free, or one with no sizes", () => {
    expect(freeAtSize(banana(3), null, "fal:fal-ai/nano-banana-pro/edit", sizes, "4K")).toEqual({ freeLeft: null, upTo: null, locked: false, needsCredit: false });
    expect(freeAtSize(banana(3), noCredit, "fal:google/nano-banana-2.1/edit", [], "model default")).toEqual({ freeLeft: 3, upTo: null, locked: true, needsCredit: false });
    expect(freeAtSize(banana(0), noCredit, "fal:google/nano-banana-2.1/edit", sizes, "4K").needsCredit).toBe(false);
  });
});
