import { expect, it, vi } from "vitest";
import { emptyRecastPayload, type ClaimedJob } from "@riff/core";
import { createRecastHandler } from "./recast.js";

it.each([
  { provider: "replicate" as const, id: "wan-video/wan-2.7-r2v", version: null },
  { provider: "replicate" as const, id: "kwaivgi/kling-v3-motion-control", version: null },
  { provider: "fal" as const, id: "alibaba/wan-3.0/reference-to-video", version: null },
  // fal's image reference endpoint is a Kling O3 model, but not the edit endpoint Recast runs on.
  { provider: "fal" as const, id: "fal-ai/kling-video/o3/standard/reference-to-video", version: null },
  // The right id on the wrong provider is not a Recast model either.
  { provider: "replicate" as const, id: "fal-ai/kling-video/o3/standard/video-to-video/edit", version: null },
])("rejects frozen Recast model $id before accessing providers or storage", async faceModel => {
  const dependencies = vi.fn(() => { throw new Error("Dependencies must not be opened"); });
  const handler = createRecastHandler(dependencies);
  const job = { payload: { ...emptyRecastPayload(), sourceAssetId: "ast_source", mode: "swap", replaceRole: "outfit", faceModel } } as unknown as ClaimedJob;
  await expect(handler(job, {} as Parameters<typeof handler>[1], new AbortController().signal)).rejects.toMatchObject({ code: "invalid_input", message: "This take's video model is not one Recast runs on." });
  expect(dependencies).not.toHaveBeenCalled();
});
