import { describe, expect, it } from "vitest";
import { schemaForPin } from "./fake/catalog.js";
import { encodeRolePick, parseRolePick } from "./models.js";
import {
  defaultProviderFor,
  listedPresetId,
  missingKeyRoles,
  picksForTier,
  presetCoverageErrors,
  presetByPick,
  pictureEndpoint,
  presetFor,
  providerPresets,
  qualityFromRoles,
  uniquePresetPins,
} from "./presets.js";
import { MODEL_ROLES } from "./roles.js";
import { capabilitiesFromSchema } from "./schema.js";

describe("presets", () => {
  it("pins low, medium and high per role per provider and a default provider per role", () => {
    expect(presetCoverageErrors()).toEqual([]);
    for (const role of MODEL_ROLES) {
      expect(presetFor(role, "replicate", "low"), role).toBeTruthy();
      expect(presetFor(role, "replicate", "medium"), role).toBeTruthy();
      expect(presetFor(role, "replicate", "high"), role).toBeTruthy();
      expect(defaultProviderFor(role)).toBe(presetFor(role)?.provider);
      // The default set is Medium for every role, with the planner one tier up.
      expect(presetFor(role)?.tier).toBe(role === "planner" ? "high" : "medium");
    }
    expect(presetFor("planner", "fal")?.id).toBe("fal-ai/any-llm");
    expect(presetFor("planner", "fal")?.version).toBe("anthropic/claude-sonnet-4.5");
    expect(presetFor("planner", "fal", "medium")?.version).toBe("deepseek/deepseek-v3.1-terminus");
    expect(presetFor("qaVision", "fal")?.version).toBe("google/gemini-2.5-flash");
    expect(presetFor("describe", "fal", "low")?.version).toBe("qwen/qwen3-vl-30b-a3b-instruct");
    expect(defaultProviderFor("planner")).toBe("replicate");
    expect(defaultProviderFor("videoPreview")).toBe("fal");
    expect(defaultProviderFor("depth")).toBe("fal");
    expect(providerPresets().some((p) => p.provider === "fal" && p.role === "planner")).toBe(true);
    expect(presetFor("planner")?.provider).toBe("replicate");
    expect(providerPresets().some((p) => p.id.toLowerCase().startsWith("openrouter/"))).toBe(false);
    expect(presetFor("segment", "fal")?.id).toBe("fal-ai/sam-3/video");
    expect(presetFor("depth", "replicate")?.id).toBe("lucataco/depth-anything-video");
    expect(presetFor("depth", "replicate")?.version).toBe("9143691405afc64c7952499a1e81e3f779535a8916c8da7154a9995f145d5e6d");
    expect(uniquePresetPins().length).toBeGreaterThan(0);
    for (const pin of providerPresets()) {
      if (pin.role !== "image" && pin.role !== "imageEdit" && pin.role !== "videoPreview" && pin.role !== "videoFinal") continue;
      // Every model that makes pictures or clips can be given some: itself, or through its own endpoint for pictures where the
      // provider splits it in two. A words-only pin with no other half would refuse the cast at that level.
      const other = pin.role === "image" ? pictureEndpoint(pin.provider, pin.id) : null;
      const takes = providerPresets().find((row) => row.provider === pin.provider && row.id === (other ?? pin.id) && (!other || row.role === "imageEdit"))!;
      const caps = capabilitiesFromSchema(schemaForPin(takes));
      expect(caps.imagesIn || caps.imageIn, `${pin.provider}:${pin.id}`).toBe(true);
    }
  });

  it("encodes and parses a role pick", () => {
    expect(encodeRolePick("fal", "fal-ai/sam-3/video")).toBe("fal:fal-ai/sam-3/video");
    expect(parseRolePick("fal:fal-ai/sam-3/video")).toEqual({ provider: "fal", id: "fal-ai/sam-3/video" });
    expect(parseRolePick("anthropic/claude-4.5-sonnet")).toEqual({
      provider: "replicate",
      id: "anthropic/claude-4.5-sonnet",
    });
    const pinned = "cjwbw/depth-anything:e5b0454205013708df48492a13a8ee4b3c412173362fc56c6b5558eb54e527e5";
    expect(parseRolePick(pinned)).toEqual({ provider: "replicate", id: pinned });
    expect(parseRolePick(`replicate:${pinned}`)).toEqual({ provider: "replicate", id: pinned });
  });

  it("flags a role whose chosen provider has no key", () => {
    const empty = Object.fromEntries(MODEL_ROLES.map((r) => [r, ""])) as Record<(typeof MODEL_ROLES)[number], string>;
    const missing = missingKeyRoles(empty, new Set(["replicate"]));
    expect(missing.some((m) => m.role === "planner")).toBe(false);
    expect(missing.some((m) => m.role === "videoPreview" && m.provider === "fal")).toBe(true);
    const filled = { ...empty, videoPreview: "replicate:alibaba/wan-3" };
    expect(missingKeyRoles(filled, new Set(["replicate"])).some((m) => m.role === "videoPreview")).toBe(false);
  });

  it("maps a quality tier onto every role and detects a custom mix", () => {
    const medium = picksForTier("medium");
    expect(qualityFromRoles(medium)).toBe("medium");
    expect(qualityFromRoles(picksForTier("low"))).toBe("low");
    expect(qualityFromRoles(picksForTier("high"))).toBe("high");
    expect(qualityFromRoles({ ...medium, image: picksForTier("high").image })).toBe("custom");
    // Medium plans with the High planner; settings saved with the old Medium planner still read as Medium.
    expect(medium.planner).toBe("replicate:openai/gpt-5.6-sol");
    expect(qualityFromRoles({ ...medium, planner: "replicate:openai/gpt-5.4" })).toBe("medium");
    expect(qualityFromRoles({ ...picksForTier("low"), planner: "replicate:openai/gpt-5.4" })).toBe("custom");
    expect(medium.videoPreview).toBe("fal:alibaba/wan-3.0/reference-to-video");
    expect(medium.qaVision).toBe("replicate:google/gemini-3-pro");
    expect(medium.image).toBe("replicate:bytedance/seedream-4.5");
    // Low too: a plan costs cents and every clip is made from it. Settings saved with the old Low planner still read as Low.
    expect(picksForTier("low").planner).toBe("replicate:openai/gpt-5.6-sol");
    expect(qualityFromRoles({ ...picksForTier("low"), planner: "replicate:openai/gpt-oss-120b" })).toBe("low");
    expect(picksForTier("low").qaVision).toBe("replicate:lucataco/qwen3-vl-8b-instruct");
    expect(picksForTier("low").image).toBe("replicate:alibaba/qwen-image-3");
    expect(picksForTier("high").planner).toBe("replicate:openai/gpt-5.6-sol");
    const falPlanner = presetFor("planner", "fal", "high");
    expect(falPlanner && listedPresetId(falPlanner)).toBe("fal-ai/any-llm:anthropic/claude-sonnet-4.5");
    expect(falPlanner && presetByPick("planner", "fal", listedPresetId(falPlanner))?.name).toBe("Claude Sonnet 4.5");
  });
});

describe("levels on one active provider", () => {
  it("take that provider's pin for every role, and pinned versions only where a pin records one", async () => {
    const { picksForTier, pinnedVersion, providerPresets, defaultProviderFor } = await import("./presets.js");
    const { MODEL_ROLES } = await import("./roles.js");
    for (const provider of ["fal", "replicate"]) {
      for (const tier of ["low", "medium", "high"] as const) {
        const picks = picksForTier(tier, provider);
        for (const role of MODEL_ROLES) {
          if (picks[role]) expect(picks[role]!.startsWith(`${provider}:`), `${provider} ${tier} ${role}`).toBe(true);
          if (providerPresets().some((p) => p.role === role && p.provider === provider)) expect(defaultProviderFor(role, provider)).toBe(provider);
        }
      }
    }
    // Without one, the free app's picks are as before.
    expect(picksForTier("medium", null)).toEqual(picksForTier("medium"));
    const community = providerPresets().find((p) => p.provider === "replicate" && /^[0-9a-f]{64}$/.test(p.version));
    if (community) expect(pinnedVersion("replicate", community.id)).toBe(community.version);
    const official = providerPresets().find((p) => p.provider === "replicate" && p.version === p.id);
    if (official) expect(pinnedVersion("replicate", official.id)).toBeNull();
    expect(pinnedVersion("fal", providerPresets().find((p) => p.provider === "fal")!.id)).toBeNull();
  });
});
