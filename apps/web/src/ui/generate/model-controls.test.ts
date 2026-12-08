import { describe, expect, it } from "vitest";
import { ONLINE, QUALITY_TIERS, modelLabel, picksForTier } from "@riff/core";
import { deployment } from "@/brand";
import { modelChoices, modelTiers, shownTier } from "./model-controls";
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

describe("Quality decides the Model list", () => {
  const keys = { fal: true, replicate: true };
  it("lists only the chosen tier's models, and every model of a role sits on some tier", () => {
    for (const role of ["videoPreview", "image", "imageEdit"] as const) {
      const all = modelChoices(role, keys);
      const byTier = QUALITY_TIERS.map((tier) => modelChoices(role, keys, undefined, tier));
      for (const [i, tier] of QUALITY_TIERS.entries()) {
        expect(byTier[i]!.length, `${role} ${tier}`).toBeGreaterThan(0);
        for (const row of byTier[i]!) expect(modelTiers(role, row.value), row.value).toContain(tier);
      }
      for (const row of all) expect(byTier.some((rows) => rows.some((r) => r.value === row.value)), row.value).toBe(true);
    }
  });

  it("shows the tier the person chose while the model is on it, else the tier whose pick the model is", () => {
    for (const tier of QUALITY_TIERS) {
      const pick = picksForTier(tier).image;
      expect(shownTier("image", pick, null)).toBe(QUALITY_TIERS.find((t) => picksForTier(t).image === pick));
      expect(shownTier("image", pick, tier)).toBe(tier);
    }
    const twoTiers = modelChoices("videoPreview", keys).find((row) => modelTiers("videoPreview", row.value).length > 1);
    if (twoTiers) {
      const [first, second] = modelTiers("videoPreview", twoTiers.value);
      expect(shownTier("videoPreview", twoTiers.value, second!)).toBe(second);
      expect(shownTier("videoPreview", twoTiers.value, null)).toBe(QUALITY_TIERS.find((t) => picksForTier(t).videoPreview === twoTiers.value) ?? first);
    }
    expect(shownTier("image", "", "high")).toBeNull();
  });
});
