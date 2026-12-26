import { expect, it, vi, beforeEach } from "vitest";
import { picksForTier, type Repository, type Storage } from "@riff/core";
import { reviewVideoInputs, reviewVideoPiecePlan } from "./input-review.js";
import { mediaHaveFaces } from "../face-track/inputs.js";
import { estimateFromQuery } from "../usage/estimate-job.js";
import { enqueueVideoJob } from "./video-api.js";
import { enqueueRecastJob } from "./recast-api.js";
import { nodeSha256 } from "../hash.js";
import type { SettingsStore } from "../settings/settings-store.js";
import type { SecretBox } from "../secrets/secrets.js";
import type { GateStore } from "../ledger/gates.js";

vi.mock("../face-track/inputs.js", () => ({ mediaHaveFaces: vi.fn() }));
vi.mock("../usage/rates-cache.js", async (original) => ({ ...(await original<typeof import("../usage/rates-cache.js")>()), loadRates: async () => ({ "google/veo-3.1": { model: "google/veo-3.1", unit: "second", microUsd: null, tariffs: { usd_per_second_720p: "0.20", usd_per_second_1080p: "0.30" } } }) }));
const repository = { getAsset: async (id: string) => ({ id, ownerId: "local", kind: "image", storageKey: id }), getGeneration: async () => null } as unknown as Repository;
const storage = {} as Storage;
const roles = picksForTier("high");
const opts = { roles, repository, storage, dataDir: "/tmp/fixture", ownerId: "local", getKey: () => "fake-token" };
beforeEach(() => { vi.mocked(mediaHaveFaces).mockReset().mockResolvedValue(false); });

it("reviews schemas and source metadata without media inference when inspection is disabled", async () => {
  vi.mocked(mediaHaveFaces).mockImplementation(async () => { throw new Error("Media inference must not run"); });
  const review = await reviewVideoInputs({ ...opts, inspectMedia: false, input: { startImageAssetId: "landscape" } });
  expect(mediaHaveFaces).not.toHaveBeenCalled();
  expect(review.hasFaces).toBe(false);
  expect(review.output).toMatchObject({ status: "ready", model: { id: review.model, provider: review.provider } });
  const foreign = { ...repository, getAsset: async () => ({ ownerId: "other" }) } as unknown as Repository;
  await expect(reviewVideoInputs({ ...opts, repository: foreign, inspectMedia: false, input: { sourceAssetId: "foreign" } })).rejects.toThrow("The source clip was not found.");
  expect(mediaHaveFaces).not.toHaveBeenCalled();
});

it.each([false, true])("retains declared face routing without media inspection, reference=%s", async reference => {
  const review = await reviewVideoInputs({ ...opts, inspectMedia: false, input: reference
    ? { references: [{ source: { type: "asset", id: "face" }, role: "identity", strength: 1 }] }
    : { hasPhotorealFace: true, startImageAssetId: "face" } });
  expect(review.hasFaces).toBe(true);
  expect(review.model).toBe(reference ? "alibaba/wan-3.0/reference-to-video" : "fal-ai/kling-video/o3/standard/reference-to-video");
  expect(mediaHaveFaces).not.toHaveBeenCalled();
});

it.each([
  { durationSec: 5, aspectRatio: "16:9", resolution: "720p", error: /Choose 4, 6, 8 seconds/ },
  { durationSec: 4, aspectRatio: "4:5", resolution: "720p", error: /native aspect ratio/ },
  { durationSec: 4, aspectRatio: "16:9", resolution: "480p", error: /listed native resolution/ },
])("rejects explicit unsupported output before normalization: $error", async ({ error, ...input }) => {
  await expect(reviewVideoInputs({ ...opts, roles: { ...roles, videoPreview: "replicate:google/veo-3.1" }, inspectMedia: false, strictOutput: true, input })).rejects.toThrow(error);
});

it("holds a chosen format to the shape of the picture, not to a size a model does not list", async () => {
  // A model that sets its own resolution has none to refuse: a chosen format must not stop a continuing shot on it.
  const ok = await reviewVideoInputs({ ...opts, inspectMedia: false, strictOutput: true, input: { durationSec: 4, aspectRatio: "16:9" } });
  expect(ok.output.status).toBe("ready");
  // The shape is still checked.
  await expect(reviewVideoInputs({ ...opts, roles: { ...roles, videoPreview: "replicate:google/veo-3.1" }, inspectMedia: false, strictOutput: true, input: { durationSec: 4, aspectRatio: "4:5" } })).rejects.toThrow(/native aspect ratio/);
});

it("leaves Recast source timing and normalization unchanged when strict output is requested", async () => {
  const input = { recast: true, sourceAssetId: "source", durationSec: 4, resolution: "unsupported", aspectRatio: "4:5" };
  const ordinary = await reviewVideoInputs({ ...opts, input });
  const strict = await reviewVideoInputs({ ...opts, strictOutput: true, input });
  expect(strict).toEqual(ordinary);
  expect(mediaHaveFaces).toHaveBeenCalledTimes(2);
});

it.each(["startImageAssetId", "lastImageAssetId", "sourceAssetId"] as const)("reviews a person in %s before enqueue", async field => {
  vi.mocked(mediaHaveFaces).mockResolvedValue(true);
  const review = await reviewVideoInputs({ ...opts, input: { [field]: "person-photo" } });
  if (field === "sourceAssetId") expect(review.model).toBe("alibaba/wan-3.0/reference-to-video");
  else expect(review.model).toMatch(/kling-video\/o3/);
  expect(review.faceNote).toBe(field === "sourceAssetId" ? "Seedance can't take real faces, so this take uses Wan 3.0" : "Seedance can't take real faces, so this take uses Kling O3");
  expect(mediaHaveFaces).toHaveBeenLastCalledWith(expect.objectContaining({ ownerId: "local", assetIds: expect.arrayContaining(["person-photo"]) }));
});

it("keeps ordinary media on the selected model", async () => {
  const review = await reviewVideoInputs({ ...opts, input: { startImageAssetId: "landscape" } });
  expect(review.model).toBe("bytedance/seedance-2.0/fast/reference-to-video");
  expect(review.faceNote).toBeNull();
});

function settingsFor(modelRoles = roles) {
  return { getModelRoles: () => modelRoles, getModelRoster: () => null, getQa: () => ({ autoReshoot: false, maxReshoots: 0 }), getRecast: () => ({ autoRetry: false }), getBudget: () => ({ perJobRetries: 0, perJobCalls: 8 }), getAutoTagNewItems: () => false, getRoutingMode: () => "settings" } as unknown as SettingsStore;
}

it("does not treat a style pack as a Veo reference", async () => {
  const modelRoles = { ...roles, videoPreview: "replicate:google/veo-3.1" };
  const review = await reviewVideoInputs({ ...opts, roles: modelRoles, input: { stylePresetId: "cel", durationSec: 4, aspectRatio: "9:16" } });
  expect(review).toMatchObject({ durationSec: 4, aspectRatio: "9:16", settingsNote: null });
});

it("marks Veo native sound unknown when the listed rate has no audio tariff", async () => {
  const modelRoles = { ...roles, videoPreview: "replicate:google/veo-3.1", videoFinal: "replicate:google/veo-3.1" };
  const estimate = await estimateFromQuery({ dataDir: "/tmp/fixture", settings: settingsFor(modelRoles), query: { kind: "video", durationSec: 4, resolution: "720p", shots: 1, count: 1, packs: 1, motionGuide: "fast", upscale: false, missing: false, hasAudio: true } });
  expect(estimate.lines.find(line => line.model === "google/veo-3.1")?.microUsd).toBeNull();
  expect(estimate.oneTake).toBeNull();
});

it("prices the retained Veo reference as eight seconds before spend", async () => {
  const modelRoles = { ...roles, videoPreview: "replicate:google/veo-3.1" };
  const references = [{ source: { type: "asset" as const, id: "scene" }, role: "scene" as const, strength: 1 }];
  const review = await reviewVideoInputs({ ...opts, roles: modelRoles, input: { references, durationSec: 4, aspectRatio: "9:16" } });
  expect(review).toMatchObject({ durationSec: 8, aspectRatio: "9:16", resolution: "720p", settingsNote: "Veo reference images use 8 seconds." });
  const estimate = await estimateFromQuery({ dataDir: "/tmp/fixture", settings: settingsFor(modelRoles), query: { kind: "video", durationSec: review.durationSec, resolution: review.resolution, shots: 1, count: 1, packs: 1, motionGuide: "fast", upscale: false, missing: false } });
  expect(estimate.lines.find(line => line.model === "google/veo-3.1")).toMatchObject({ units: 8, microUsd: 1600000 });
});

it.each(["startImageAssetId", "lastImageAssetId"] as const)("the video enqueue path checks %s before storing the job", async field => {
  vi.mocked(mediaHaveFaces).mockResolvedValue(true);
  const enqueue = vi.fn(async (request: object) => request);
  await enqueueVideoJob({ ownerId: "local", body: { groupId: "review", prompt: "Walk", [field]: "person-photo" }, queue: { enqueue, list: async () => ({ items: [], nextCursor: null }), get: async () => null } as unknown as import("@riff/core").JobQueue, settings: settingsFor(), secrets: { getText: () => "fake-token" } as unknown as SecretBox, gates: {} as GateStore, repository, storage, dataDir: "/tmp/fixture", hash: nodeSha256 });
  expect(enqueue).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({ model: expect.stringMatching(/kling-video\/o3/), resolution: "model default", faceNote: "Seedance can't take real faces, so this take uses Kling O3" }) }));
});

it("the Recast enqueue path checks its source and stores the route notice", async () => {
  vi.mocked(mediaHaveFaces).mockResolvedValue(true);
  const enqueue = vi.fn(async (request: object) => request);
  await enqueueRecastJob({ ownerId: "local", body: { mode: "swap", replaceRole: "outfit", sourceAssetId: "person-clip" }, queue: { enqueue } as unknown as import("@riff/core").JobQueue, settings: settingsFor(), secrets: { getText: () => "fake-token" } as unknown as SecretBox, repository, storage, dataDir: "/tmp/fixture", hash: nodeSha256 });
  expect(enqueue).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({ faceModel: { provider: "replicate", id: "kwaivgi/kling-v3-omni-video", version: null }, faceNote: "Recast uses Kling Omni." }) }));
});

it("swaps Recast off Kling O3 because it cannot take a motion guide", async () => {
  vi.mocked(mediaHaveFaces).mockResolvedValue(true);
  const modelRoles = { ...roles, videoPreview: "fal:fal-ai/kling-video/o3/standard/reference-to-video" };
  const review = await reviewVideoInputs({ ...opts, roles: modelRoles, input: { recast: true, sourceAssetId: "person-clip", references: [{ source: { type: "asset", id: "face" }, role: "identity", strength: 1 }] } });
  expect(review.model).toBe("kwaivgi/kling-v3-omni-video");
  expect(review.faceNote).toBe("Recast uses Kling Omni.");
});

it("swaps Recast off Veo 3.1 onto Kling Omni for a motion guide", async () => {
  vi.mocked(mediaHaveFaces).mockResolvedValue(true);
  const modelRoles = { ...roles, videoPreview: "replicate:google/veo-3.1" };
  const review = await reviewVideoInputs({ ...opts, roles: modelRoles, input: { recast: true, sourceAssetId: "person-clip", references: [{ source: { type: "asset", id: "face" }, role: "identity", strength: 1 }] } });
  expect(review.model).toBe("kwaivgi/kling-v3-omni-video");
  expect(review.faceNote).toBe("Recast uses Kling Omni.");
});

it("keeps Kling Omni as the Recast preview pick", async () => {
  vi.mocked(mediaHaveFaces).mockResolvedValue(true);
  const modelRoles = { ...roles, videoPreview: "replicate:kwaivgi/kling-v3-omni-video" };
  const review = await reviewVideoInputs({ ...opts, roles: modelRoles, input: { recast: true, sourceAssetId: "person-clip", references: [{ source: { type: "asset", id: "face" }, role: "identity", strength: 1 }] } });
  expect(review.model).toBe("kwaivgi/kling-v3-omni-video");
  expect(review.faceNote).toBe("Recast uses Kling Omni.");
});

it("stops Recast on Fal when Wan is rejected and no remaining pin takes a motion guide", async () => {
  vi.mocked(mediaHaveFaces).mockResolvedValue(true);
  await expect(reviewVideoInputs({
    ...opts,
    input: {
      recast: true,
      sourceAssetId: "person-clip",
      rejectedFaceModels: ["kwaivgi/kling-v3-omni-video"],
      references: [{ source: { type: "asset", id: "face" }, role: "identity", strength: 1 }],
    },
  })).rejects.toThrow(/Kling Omni could not accept/);
});


it("prices HD reference inputs with the eight-second 1080p tariff", async () => {
  const modelRoles = { ...roles, videoFinal: "replicate:google/veo-3.1" };
  const references = [{ source: { type: "asset" as const, id: "scene" }, role: "scene" as const, strength: 1 }];
  const review = await reviewVideoInputs({ ...opts, roles: modelRoles, input: { quality: "final", references, durationSec: 4 } });
  expect(review).toMatchObject({ durationSec: 8, resolution: "1080p" });
  const estimate = await estimateFromQuery({ dataDir: "/tmp/fixture", settings: settingsFor(modelRoles), query: { kind: "hd", durationSec: review.durationSec, resolution: review.resolution, shots: 1, count: 1, packs: 1, motionGuide: "fast", upscale: false, missing: false } });
  expect(estimate.oneTake).toBe(2400000);
});

it("preserves a long source's timing for automatic splitting on the compatible face model", async () => {
  vi.mocked(mediaHaveFaces).mockResolvedValue(true);
  const sourceRepository = { ...repository, getAsset: async () => ({ id: "long", ownerId: "local", kind: "video", storageKey: "long", durationSec: 20, bytes: 1000, width: 1280, height: 720 }) } as unknown as Repository;
  const review = await reviewVideoInputs({ ...opts, repository: sourceRepository, allowSplit: true, input: { sourceAssetId: "long", durationSec: 20 } });
  expect(review).toMatchObject({ durationSec: 20, model: "alibaba/wan-3.0/reference-to-video", resolution: "480p" });
});

it("rejects a Recast source over its own 30 second rule before paid work", async () => {
  const assets = { ...repository, getAsset: async () => ({ id: "long", ownerId: "local", kind: "video", storageKey: "long", durationSec: 30.01, bytes: 1000, width: 1280, height: 720 }) } as unknown as Repository;
  await expect(reviewVideoInputs({ ...opts, repository: assets, allowSplit: true, input: { recast: true, sourceAssetId: "long", durationSec: 4 } })).rejects.toThrow(/30 seconds/);
});

it("rejects a reference clip past the model's own documented window before paid work", async () => {
  const assets = { ...repository, getAsset: async () => ({ id: "long", ownerId: "local", kind: "video", storageKey: "long", durationSec: 50, bytes: 1000, width: 1280, height: 720 }) } as unknown as Repository;
  await expect(reviewVideoInputs({ ...opts, repository: assets, allowSplit: false, input: { recast: false, sourceAssetId: "long", durationSec: 4 } })).rejects.toThrow(/takes clips up to/);
});

it("keeps a Generate motion reference independent from its native output length", async () => {
  const assets = { ...repository, getAsset: async () => ({ id: "motion", ownerId: "local", kind: "video", storageKey: "motion", durationSec: 5, bytes: 1000, width: 1280, height: 720 }) } as unknown as Repository;
  const review = await reviewVideoPiecePlan({ ...opts, roles: { ...roles, videoPreview: "fal:alibaba/wan-3.0/reference-to-video" }, repository: assets, input: { durationSec: 4, motionGuide: { clipAssetId: "motion" } } });
  expect(review.piecePlan).toBeUndefined();
  expect(review.durationSec).toBe(4);
});

it.each(["draft", "final"] as const)("pins Recast %s to Omni despite a frozen alternative pick", async quality => {
  const review = await reviewVideoInputs({ ...opts, input: { recast: true, quality, durationSec: 4, sourceAssetId: "source", faceModel: { provider: "replicate", id: "wan-video/wan-2.7-r2v", version: null } } });
  expect(review.provider).toBe("replicate");
  expect(review.model).toBe("kwaivgi/kling-v3-omni-video");
});
