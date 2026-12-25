import { describe, expect, it } from "vitest";
import { picksForTier, type Job, type Repository, type Storage } from "@riff/core";
import { faceRecoveryForJob } from "./face-recovery.js";

const opts = { roles: picksForTier("high"), getKey: () => "fake-token", repository: {} as Repository, storage: {} as Storage };
const base = { kind: "recast", status: "failed", error: { code: "likeness_rejected" }, payload: { references: [], quality: "draft" }, checkpoint: { faceModel: "fal-ai/kling-video/o3/standard/reference-to-video" } } as unknown as Job;

describe("face recovery eligibility", () => {
  it("uses the actual rejected model and returns a different eligible label", async () => {
    const recovery = await faceRecoveryForJob({ ...opts, job: base });
    expect(recovery?.rejectedIds).toContain("fal-ai/kling-video/o3/standard/reference-to-video");
    expect(recovery?.pick.id).toBe("alibaba/wan-3.0/reference-to-video");
    expect(recovery?.label).toBe("Wan 3.0");
  });
  it("returns no action once all different eligible pins have been rejected", async () => {
    const job = { ...base, payload: { ...base.payload as object, rejectedFaceModels: ["fal-ai/kling-video/o3/standard/reference-to-video", "alibaba/wan-3.0/reference-to-video", "kling/v4.5-preview/image-to-video", "kling/v4/reference-to-video", "alibaba/happy-wan/image-to-video", "pixverse/v7/image-to-video"] } };
    expect(await faceRecoveryForJob({ ...opts, job })).toBeNull();
  });
  it("offers no video model for a refused picture", async () => {
    expect(await faceRecoveryForJob({ ...opts, job: { ...base, kind: "image" } as Job })).toBeNull();
  });
  it("does not inspect models for other failure kinds", async () => {
    expect(await faceRecoveryForJob({ ...opts, job: { ...base, error: { code: "timeout", message: "Failed", hint: "Reshoot" } } })).toBeNull();
  });
});

it.each([false, true])("Recast recovery freezes the failed inputs and stops when exhausted=%s", async exhausted => {
  const { enqueueRecastJob } = await import("./recast-api.js");
  const { emptyRecastPayload } = await import("@riff/core");
  const { nodeSha256 } = await import("../hash.js");
  const { vi } = await import("vitest");
  const job = {
    ...base,
    id: "job_failed", ownerId: "local",
    payload: { ...emptyRecastPayload(), mode: "swap", replaceRole: "outfit", sourceAssetId: "original-source", prompt: "original prompt", rejectedFaceModels: exhausted ? ["alibaba/wan-3.0/reference-to-video", "kling/v4.5-preview/image-to-video", "kling/v4/reference-to-video", "alibaba/happy-wan/image-to-video", "pixverse/v7/image-to-video"] : [] },
  } as Job;
  const enqueue = vi.fn(async (request: object) => request);
  const queue = { get: async () => job, enqueue } as unknown as import("@riff/core").JobQueue;
  const request = enqueueRecastJob({ ownerId: "local", body: { reshoot: job.id, sourceAssetId: "changed-source", prompt: "changed prompt" }, queue, hash: nodeSha256,
    settings: { getModelRoles: () => opts.roles, getModelRoster: () => null } as unknown as import("../settings/settings-store.js").SettingsStore,
    secrets: { getText: opts.getKey } as unknown as import("../secrets/secrets.js").SecretBox,
    repository: { ...opts.repository, getAsset: async () => ({ ownerId: "local", durationSec: 4 }) } as unknown as import("@riff/core").Repository, storage: opts.storage,
  });
  if (exhausted) {
    await expect(request).rejects.toMatchObject({ message: "No different face model is available." });
    expect(enqueue).not.toHaveBeenCalled();
  } else {
    await request;
    expect(enqueue).toHaveBeenCalledOnce();
    expect(enqueue.mock.calls[0]?.[0]).toMatchObject({ payload: {
      sourceAssetId: "original-source", prompt: "original prompt", rejectedFaceModels: ["fal-ai/kling-video/o3/standard/reference-to-video"],
      faceModel: { provider: "fal", id: "alibaba/wan-3.0/reference-to-video" },
    } });
  }
});
