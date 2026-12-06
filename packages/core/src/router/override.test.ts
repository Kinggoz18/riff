import { describe, expect, it } from "vitest";
import { MODEL_ROLES, type ModelRole } from "../provider/roles.js";
import { effectiveOverride, parseModelOverride, withModelOverride } from "./override.js";

const roles = Object.fromEntries(MODEL_ROLES.map((r) => [r, `replicate:owner/${r}`])) as Record<ModelRole, string>;

describe("model override", () => {
  it("parses only a known provider and an id", () => {
    expect(parseModelOverride({ provider: "fal", id: " a/b ", version: "v1" })).toEqual({ provider: "fal", id: "a/b", version: "v1" });
    expect(parseModelOverride({ provider: "other", id: "a/b" })).toBeNull();
    expect(parseModelOverride({ provider: "fal", id: "" })).toBeNull();
    expect(parseModelOverride("fal:a/b")).toBeNull();
  });

  it("replaces one role and leaves the rest", () => {
    const next = withModelOverride(roles, "videoPreview", { provider: "fal", id: "x/y" });
    expect(next.videoPreview).toBe("fal:x/y");
    expect(next.image).toBe(roles.image);
    expect(withModelOverride(roles, "videoPreview", null)).toBe(roles);
  });

  it("stores nothing when the override equals Settings", () => {
    expect(effectiveOverride(roles, "image", { provider: "replicate", id: "owner/image" })).toBeNull();
    expect(effectiveOverride(roles, "image", { provider: "fal", id: "x/y" })).toEqual({ provider: "fal", id: "x/y" });
  });
});
