import { describe, expect, it } from "vitest";
import { codeFaces, defaultPolicy, defaultPolicyWarnings, mergePolicy } from "./policy.js";

describe("router policy", () => {
  it("loads the bundled policy with no warnings", () => {
    const policy = defaultPolicy();
    expect(defaultPolicyWarnings()).toEqual([]);
    expect(Object.keys(policy.models)).toContain("fal:minimax/h3-max/reference-to-video");
    expect(policy.chains.faces).toEqual(["fal:fal-ai/kling-video/o3/standard/reference-to-video", "replicate:kwaivgi/kling-v3-omni-video"]);
    expect(policy.models["fal:minimax/h3/reference-to-video"]?.send).toEqual({ prompt_expansion_mode: "disabled" });
  });

  it("treats Wan as sometimes and MiniMax and O3 Pro as not proven for faces", () => {
    const { models } = defaultPolicy();
    expect(models["fal:alibaba/wan-3.0/reference-to-video"]?.realFaces).toBe("sometimes");
    expect(models["fal:minimax/h3/reference-to-video"]?.realFaces).toBe("unknown");
    expect(models["fal:fal-ai/kling-video/o3/pro/reference-to-video"]?.realFaces).toBe("unknown");
  });

  it("lets a user file add and override a model", () => {
    const { policy, warnings } = mergePolicy(defaultPolicy(), {
      maxFinalUsd: 1.5,
      models: { "fal:acme/new-model": { tier: "economy", realFaces: "unknown", startFrame: true, usdPerSec: { "720p": 0.07 } } },
      chains: { noStartFrame: ["fal:acme/new-model"] },
    });
    expect(warnings).toEqual([]);
    expect(policy.maxFinalUsd).toBe(1.5);
    expect(policy.models["fal:acme/new-model"]?.usdPerSec).toEqual({ "720p": 0.07 });
    expect(policy.chains.noStartFrame).toEqual(["fal:acme/new-model"]);
    expect(policy.chains.faces).toEqual(defaultPolicy().chains.faces);
  });

  it("can only be stricter than the code about faces", () => {
    expect(codeFaces("fal:bytedance/seedance-2.0/reference-to-video")).toBe("no");
    const { policy, warnings } = mergePolicy(defaultPolicy(), {
      models: {
        "fal:bytedance/seedance-2.0/reference-to-video": { tier: "premium", realFaces: "yes", startFrame: true },
        "fal:fal-ai/kling-video/o3/standard/reference-to-video": { tier: "standard", realFaces: "no", startFrame: true },
        "fal:acme/unproven": { tier: "economy", realFaces: "yes", startFrame: true },
      },
    });
    expect(policy.models["fal:bytedance/seedance-2.0/reference-to-video"]?.realFaces).toBe("no");
    expect(policy.models["fal:fal-ai/kling-video/o3/standard/reference-to-video"]?.realFaces).toBe("no");
    expect(policy.models["fal:acme/unproven"]?.realFaces).toBe("unknown");
    expect(warnings.filter((w) => w.includes("only be stricter"))).toHaveLength(2);
  });

  it("skips bad entries with a warning and keeps the base", () => {
    const base = defaultPolicy();
    const { policy, warnings } = mergePolicy(base, {
      preference: "fast",
      models: { nonsense: {}, "fal:x/y": { tier: "gold", realFaces: "yes" }, "fal:ok/ok": { tier: "economy", realFaces: "no", startFrame: false, durationSec: [9, 3] } },
      chains: { faces: ["fal:missing/model"] },
    });
    expect(policy.preference).toBe(base.preference);
    expect(policy.models["fal:x/y"]).toBeUndefined();
    expect(policy.models["fal:ok/ok"]?.durationSec).toBeUndefined();
    expect(policy.chains.faces).toEqual([]);
    expect(warnings.join(" ")).toMatch(/preference/);
    expect(warnings.join(" ")).toMatch(/nonsense/);
    expect(warnings.join(" ")).toMatch(/tier/);
    expect(warnings.join(" ")).toMatch(/durationSec/);
    expect(warnings.join(" ")).toMatch(/not a listed model/);
  });

  it("falls back to the base for a non-object file or an unknown version", () => {
    const base = defaultPolicy();
    expect(mergePolicy(base, "x").policy).toBe(base);
    expect(mergePolicy(base, { version: 2 }).policy).toBe(base);
  });
});
