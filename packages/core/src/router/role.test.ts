import { describe, expect, it } from "vitest";
import { isRiffError } from "../errors.js";
import { createFakeProvider } from "../provider/fake/adapter.js";
import { listedPresetId, presetFor } from "../provider/presets.js";
import { MODEL_ROLES, type ModelRole } from "../provider/roles.js";
import { draftPlan, hdPlan, loadRoleModel, resolveRole, shotPlan, usageFromPaid, videoRoleForQuality } from "./role.js";

const empty = Object.fromEntries(MODEL_ROLES.map((r) => [r, ""])) as Record<ModelRole, string>;

describe("role router", () => {
  it("draft and hd use each role's own provider", () => {
    const roles = {
      ...empty,
      videoPreview: "fal:alibaba/wan-3.0/text-to-video",
      videoFinal: "replicate:kwaivgi/kling-v3-omni-video",
      upscale: "replicate:topazlabs/video-upscale",
    };
    expect(videoRoleForQuality("draft")).toBe("videoPreview");
    expect(videoRoleForQuality("final")).toBe("videoFinal");
    expect(draftPlan(roles).video).toEqual({ provider: "fal", id: "alibaba/wan-3.0/text-to-video", version: null });
    expect(hdPlan(roles, true)).toEqual({
      video: { provider: "replicate", id: "kwaivgi/kling-v3-omni-video", version: null },
      upscale: { provider: "replicate", id: "topazlabs/video-upscale", version: null },
    });
    expect(hdPlan(roles, false).upscale).toBeNull();
    expect(shotPlan(roles, "draft", true)).toEqual({ video: draftPlan(roles).video, upscale: null });
    expect(shotPlan(roles, "final", true)).toEqual(hdPlan(roles, true));
  });

  it("splits a pinned version from a custom model ref", () => {
    const roles = {
      ...empty,
      depth: "replicate:cjwbw/depth-anything:e5b0454205013708df48492a13a8ee4b3c412173362fc56c6b5558eb54e527e5",
    };
    expect(resolveRole(roles, "depth")).toEqual({
      provider: "replicate",
      id: "cjwbw/depth-anything",
      version: "e5b0454205013708df48492a13a8ee4b3c412173362fc56c6b5558eb54e527e5",
    });
  });

  it("does not use the other provider when a role is empty", () => {
    const roles = { ...empty, videoPreview: "fal:alibaba/wan-3.0/text-to-video" };
    expect(() => hdPlan(roles, false)).toThrow();
    try {
      resolveRole(roles, "videoFinal");
    } catch (e) {
      expect(isRiffError(e, "invalid_input")).toBe(true);
    }
  });

  it("records provider and job id on a usage row", () => {
    const row = usageFromPaid({
      userId: "u",
      jobId: "job_1",
      role: "videoPreview",
      pick: { provider: "fal", id: "alibaba/wan-3.0/text-to-video", version: null },
      result: { artifacts: [], costMicroUsd: 0, costSource: "not_reported", predictionId: "ep::req" },
    });
    expect(row.provider).toBe("fal");
    expect(row.providerJobId).toBe("ep::req");
    expect(row.model).toBe("alibaba/wan-3.0/text-to-video");
    expect(row.costSource).toBe("settling");
  });

  it("keeps a cost that came with the call, and one with no prediction to look up stays an estimate", () => {
    const base = { userId: "u", jobId: "job_1", role: "videoPreview" as const, pick: { provider: "fal" as const, id: "m", version: null } };
    expect(usageFromPaid({ ...base, result: { artifacts: [], costMicroUsd: 0, costSource: "reported", predictionId: "local:1" } })).toMatchObject({ costSource: "reported", costMicroUsd: 0 });
    expect(usageFromPaid({ ...base, result: { artifacts: [], costMicroUsd: 0, costSource: "not_reported", predictionId: "" } }).costSource).toBe("not_reported");
  });

  it("accepts a Fal planner pin and keeps the listed model name", () => {
    const row = presetFor("planner", "fal", "medium");
    expect(row).toBeTruthy();
    const roles = { ...empty, planner: `fal:${listedPresetId(row!)}` };
    expect(resolveRole(roles, "planner")).toEqual({ provider: "fal", id: "fal-ai/any-llm", version: "deepseek/deepseek-v3.1-terminus" });
  });

  it("loadRoleModel pins a version on the fake provider", async () => {
    const pin = presetFor("depth", "replicate", "medium");
    expect(pin).toBeTruthy();
    const client = createFakeProvider({ kind: "replicate" });
    const model = await loadRoleModel(client, { provider: "replicate", id: pin!.id, version: pin!.version });
    expect(model.versionId).toBe(pin!.version);
  });

  it("runs a community model on its pinned version when the pick names none, and an official one as it is", async () => {
    const pin = presetFor("depth", "replicate", "medium")!;
    const asked: string[] = [];
    const client = createFakeProvider({ kind: "replicate" });
    const watched = { ...client, getVersion: (id: string, version: string) => { asked.push(version); return client.getVersion(id, version); } };
    const model = await loadRoleModel(watched, { provider: "replicate", id: pin.id, version: null });
    expect(asked).toEqual([pin.version]);
    expect(model.versionId).toBe(pin.version);
    const official = { ...watched, getModel: async (id: string) => ({ ...(await client.getModel(id)), official: true }) };
    asked.length = 0;
    await loadRoleModel(official, { provider: "replicate", id: pin.id, version: null });
    expect(asked).toEqual([]);
  });
});
