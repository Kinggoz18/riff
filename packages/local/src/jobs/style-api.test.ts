import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { iso, newId, picksForTier } from "@riff/core";
import { nodeSha256 } from "../hash.js";
import { openLocal } from "../runtime.js";
import { enqueueStylePreviews } from "./style-api.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), "riff-style-"));
  dirs.push(dir);
  mkdirSync(join(dir, "files"), { recursive: true });
  mkdirSync(join(dir, "tmp"), { recursive: true });
  writeFileSync(join(dir, "secret.key"), randomBytes(32));
  return dir;
}

describe("style pack previews", () => {
  it("make previews enqueues one job for a pack without images and skips a pack that already has images", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("replicate", Buffer.from("fake-token"));
    s.secrets.set("fal", Buffer.from("fake-token"));
    s.settings.set("modelRoles", picksForTier("medium"));
    const deps = {
      ownerId: "local",
      groupId: "group_style",
      queue: s.jobQueue,
      settings: s.settings,
      secrets: s.secrets,
      repository: s.repository,
      hash: nodeSha256,
    };
    const first = await enqueueStylePreviews({ ...deps, packId: "cel" });
    expect(first).toBeTruthy();
    expect(first?.idempotencyKey).toBe("style-pack:cel");
    expect((first?.payload as { stylePackId?: string; n?: number }).stylePackId).toBe("cel");
    expect((first?.payload as { n?: number }).n).toBeGreaterThanOrEqual(1);
    expect((first?.payload as { n?: number }).n).toBeLessThanOrEqual(4);
    const again = await enqueueStylePreviews({ ...deps, packId: "cel" });
    expect(again?.id).toBe(first?.id);
    const now = iso(Date.now());
    await s.repository.saveReference({
      id: newId("reference"),
      ownerId: "local",
      kind: "style",
      name: "Watercolor",
      notes: "soft watercolor washes on paper",
      assetIds: ["ast_a", "ast_b", "ast_c"],
      createdAt: now,
      updatedAt: now,
    });
    const skipped = await enqueueStylePreviews({ ...deps, packId: "watercolor" });
    expect(skipped).toBeNull();
    const listed = await s.jobQueue.list({ ownerId: "local", kind: ["image"] }, { limit: 20 });
    expect(listed.items.filter((job) => (job.payload as { stylePackId?: string }).stylePackId === "watercolor")).toHaveLength(0);

    const claimed = await s.jobQueue.claim({ kinds: ["image"] });
    expect(claimed?.id).toBe(first?.id);
    await s.jobQueue.complete(claimed!.id, claimed!.claimToken, {
      assetIds: [],
      generationId: "gen_style_preview",
      providerJobId: "pred_style",
      artifactSha256: "abc",
      costMicroUsd: 0,
      costSource: "not_reported",
    });
    const remade = await enqueueStylePreviews({ ...deps, packId: "cel" });
    expect(remade?.id).not.toBe(first?.id);
    expect(remade?.idempotencyKey).toMatch(/^style-pack:cel:/);
    expect(remade?.status).toBe("queued");
    s.db.close();
  }, 45_000);

  it("openLocal does not enqueue style-pack jobs", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    const listed = await s.jobQueue.list({ ownerId: "local" }, { limit: 50 });
    expect(listed.items.filter((job) => String((job.payload as { stylePackId?: string }).stylePackId ?? "").length > 0)).toEqual([]);
    expect(listed.items.filter((job) => (job.idempotencyKey ?? "").startsWith("style-pack:"))).toEqual([]);
    s.db.close();
  });
});

it("uses each shipped cover as style only until Library images exist", async () => {
  const { STYLE_PACKS, buildImageInput, emptyImagePayload } = await import("@riff/core");
  const { stylePackReferenceUse } = await import("./style-api.js");
  const { prepareReferences, bindPreparedReferences } = await import("../worker/handlers/reference-snapshot.js");
  const { readFile } = await import("node:fs/promises");
  const s = openLocal({ dataDir: tmp(), start: false });
  expect(STYLE_PACKS.filter((row) => row.cover)).toHaveLength(10);
  for (const pack of STYLE_PACKS) {
    const use = await stylePackReferenceUse({ id: pack.id, ownerId: "local", repository: s.repository });
    expect(use?.role).toBe("style");
    const prepared = await prepareReferences({ repository: s.repository, storage: s.getStorage(), uses: [use!], cap: 4 });
    const bytes = await readFile(join("apps/web/public", pack.cover));
    expect(bytes.subarray(0, 4).toString()).toBe("RIFF");
    const cover = `data:image/webp;base64,${bytes.toString("base64")}`;
    expect(prepared.slots).toEqual([]);
    expect(prepared.covers).toEqual([use]);
    const input = buildImageInput({ components: { schemas: { Input: { properties: { prompt: { type: "string" }, subject_reference: { type: "string" }, style_reference_images: { type: "array" } } } } } }, { ...emptyImagePayload(), prompt: "A boat" }, { slots: [{ url: cover, role: "style", strength: 0.7 }] });
    expect(input).toEqual({ prompt: "A boat\n\nStyle Image 1: style only, use its look, not its content.", style_reference_images: [cover] });
    await s.repository.saveReference({ id: `ref_${pack.id}`, ownerId: "local", kind: "style", name: pack.label, notes: pack.phrase, assetIds: ["ast_preview"], createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" });
    const open = { components: { schemas: { Input: { properties: { prompt: { type: "string" }, style_reference_images: { type: "array" } } } } } };
    const bound = await bindPreparedReferences({ prepared, repository: s.repository, storage: s.getStorage(), model: { id: "image", name: "Image", versionId: null, description: "", schema: open, caps: (await import("@riff/core")).capabilitiesFromSchema(open), rates: {} }, need: { identity: [] }, prompt: "A boat", build: (slots, snapshot) => buildImageInput(open, { ...emptyImagePayload(), prompt: "A boat" }, { slots, legend: snapshot.legend }) });
    expect(bound.note).toBeNull();
    expect(bound.input).toEqual(input);
    const restored = await prepareReferences({ repository: s.repository, storage: s.getStorage(), uses: [use!], cap: 4, snapshot: bound.snapshot });
    expect(restored.snapshot).toEqual(bound.snapshot);
    expect(await stylePackReferenceUse({ id: pack.id, ownerId: "local", repository: s.repository })).toEqual({ source: { type: "reference", id: `ref_${pack.id}` }, role: "style", strength: 0.7 });
  }
  s.db.close();
});
