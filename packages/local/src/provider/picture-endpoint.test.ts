import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pictureEndpoint, picksForTier, providerPresets, type ImagePayload, type QualityTier } from "@riff/core";
import { describe, expect, it } from "vitest";
import { nodeSha256 } from "../hash.js";
import { readGenerateCaps } from "../jobs/generate-caps.js";
import { enqueueImageJob } from "../jobs/image-api.js";
import { openLocal } from "../runtime.js";
import { estimateFromQuery } from "../usage/estimate-job.js";

function app(tier: QualityTier) {
  const dataDir = mkdtempSync(join(tmpdir(), "riff-picture-endpoint-"));
  mkdirSync(join(dataDir, "files"), { recursive: true });
  writeFileSync(join(dataDir, "secret.key"), randomBytes(32), { mode: 0o600 });
  const s = openLocal({ dataDir, start: false });
  s.secrets.set("fal", Buffer.from("fake-token"));
  const fal = Object.fromEntries(providerPresets().filter((row) => row.provider === "fal" && row.tier === tier).map((row) => [row.role, `fal:${row.id}`]));
  s.settings.set("modelRoles", { ...picksForTier(tier), ...fal } as never);
  return { s, dataDir };
}

describe("a picture model split into an endpoint for words and one for pictures", () => {
  it("knows each words-only pin's other half, and leaves models with one endpoint alone", () => {
    expect(pictureEndpoint("fal", "openai/gpt-image-2")).toBe("openai/gpt-image-2/edit");
    expect(pictureEndpoint("fal", "openai/gpt-image-2:openai/gpt-image-2")).toBe("openai/gpt-image-2/edit");
    expect(pictureEndpoint("fal", "alibaba/qwen-image-3/text-to-image")).toBe("alibaba/qwen-image-3/edit");
    expect(pictureEndpoint("fal", "openai/gpt-image-2.6/sunburst/text-to-image")).toBe("openai/gpt-image-2.6/sunburst/edit");
    expect(pictureEndpoint("fal", "google/nano-banana-3")).toBe("google/nano-banana-3/edit");
    expect(pictureEndpoint("fal", "openai/gpt-image-2/edit")).toBeNull();
    expect(pictureEndpoint("fal", "google/nano-banana-2.1/edit")).toBeNull();
    expect(pictureEndpoint("replicate", "openai/gpt-image-2")).toBeNull();
    expect(pictureEndpoint("fal", "someone/else")).toBeNull();
  });

  it.each(["low", "medium", "high"] as const)("takes attached pictures and people named in the words at %s", async (tier) => {
    const { s } = app(tier);
    const now = new Date().toISOString();
    for (const id of ["ast_juno", "ast_kitchen"]) await s.repository.saveAsset({ id, ownerId: "local", kind: "image", source: "upload", storageKey: `assets/local/${id}/original.png`, contentType: "image/png", bytes: 1, width: 64, height: 64, durationSec: null, posterKey: null, createdAt: now });
    const make = (references: ImagePayload["references"]) => enqueueImageJob({
      ownerId: "local", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, hash: nodeSha256,
      body: { prompt: "Juno stands behind the wooden table.", groupId: "group_one", aspectRatio: "9:16", references },
    });
    const job = await make([
      { source: { type: "asset", id: "ast_juno" }, role: "identity", strength: 1 },
      { source: { type: "asset", id: "ast_kitchen" }, role: "scene", strength: 1 },
    ] as ImagePayload["references"]);
    expect(job.payload.references).toHaveLength(2);
    await expect(make([])).resolves.toBeTruthy();
    const caps = await readGenerateCaps({ settings: s.settings, secrets: s.secrets });
    expect(caps.imageTakesPromptOnly).toBe(false);
    expect(caps.imageReferenceMax).toBeGreaterThan(1);
    s.db.close();
  });

  it("prices a picture with pictures attached on the endpoint it runs on", async () => {
    const { s, dataDir } = app("high");
    s.settings.set("modelRoles", { ...picksForTier("high"), image: "fal:openai/gpt-image-2" } as never);
    const price = (hasReferences: boolean) => estimateFromQuery({ dataDir, settings: s.settings, query: { kind: "image", count: 1, durationSec: 0, shots: 1, packs: 1, hasReferences } as never });
    const model = async (hasReferences: boolean) => (await price(hasReferences)).lines[0]!.model;
    expect(await model(false)).toBe("openai/gpt-image-2");
    expect(await model(true)).toBe("openai/gpt-image-2/edit");
    s.settings.set("modelRoles", { ...picksForTier("high"), image: "fal:google/nano-banana-3" } as never);
    expect(await model(false)).toBe("google/nano-banana-3");
    expect(await model(true)).toBe("google/nano-banana-3/edit");
    s.db.close();
  });
});
