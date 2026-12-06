import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import type { Asset, Repository } from "@riff/core";
import { fakeClipBytes } from "@riff/core/testing";
import { LocalStorage } from "../storage/local-storage.js";
import { backfillVideoPosters } from "./posters.js";
it("repairs an older generated clip's cover without changing its bytes or identity", async () => {
  const dir = await mkdtemp(join(tmpdir(), "riff-poster-test-"));
  try {
    const storage = new LocalStorage(dir);
    const bytes = fakeClipBytes();
    await storage.put("original.mp4", bytes, { contentType: "video/mp4" });
    let asset = { id: "ast_old", ownerId: "local", kind: "video", source: "generated", storageKey: "original.mp4", posterKey: null } as Asset;
    const saveAsset = vi.fn(async (next: Asset) => asset = next);
    const repository = { listAssets: async () => ({ items: [asset], nextCursor: null }), getAsset: async () => asset, saveAsset } as unknown as Repository;
    await backfillVideoPosters(repository, storage, "local");
    expect(asset.posterKey).toBeTruthy();
    expect((await storage.head(asset.posterKey!))?.contentType).toBe("image/png");
    expect((await storage.head("original.mp4"))?.bytes).toBe(bytes.length);
    expect(asset.id).toBe("ast_old");
    await backfillVideoPosters(repository, storage, "local");
    expect(saveAsset).toHaveBeenCalledTimes(1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
