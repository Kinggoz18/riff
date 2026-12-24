import { describe, expect, it } from "vitest";
import type { Asset } from "@riff/core";
import { MemoryRepository } from "@riff/core/testing";
import { placedRepository, runFilingFor } from "./place-scope.js";

const asset = (id: string, over: Partial<Asset> = {}): Asset => ({ id, ownerId: "u1", kind: "video", source: "generated", storageKey: `assets/u1/${id}/original`, contentType: "video/mp4", bytes: 1, width: 1, height: 1, durationSec: 1, posterKey: null, createdAt: "2026-01-01T00:00:00.000Z", ...over });
const place = { projectId: "p1", shotId: "s1", part: "clip" as const };

describe("filing what a job saves", () => {
  it("files it in the job's film, and leaves everything else as it is", async () => {
    const repository = placedRepository(new MemoryRepository());
    await runFilingFor({ kind: "video", payload: { projectId: "p1", shotId: "s1", quality: "draft" } }, () => repository.saveAsset(asset("take")));
    await runFilingFor({ kind: "video", payload: { projectId: "p1", shotId: null } }, () => repository.saveAsset(asset("create")));
    await repository.saveAsset(asset("upload", { source: "upload" }));
    expect([(await repository.getAsset("take"))?.place, (await repository.getAsset("create"))?.place, (await repository.getAsset("upload"))?.place]).toEqual([place, undefined, undefined]);
    // A new name keeps the place.
    await repository.saveAsset({ ...(await repository.getAsset("take"))!, name: "The knock" });
    expect((await repository.getAsset("take"))?.place).toEqual(place);
  });
  it("another version goes where its file is, for its owner and the same kind of file only", async () => {
    const repository = placedRepository(new MemoryRepository());
    await repository.saveAsset(asset("take", { place }));
    const from = (id: string, over: Partial<Asset> = {}) => runFilingFor({ kind: "cutout", payload: { assetId: "take" } }, () => repository.saveAsset(asset(id, over)));
    await from("cut"); await from("sound", { kind: "audio" }); await from("theirs", { ownerId: "u2" });
    expect([(await repository.getAsset("cut"))?.place, (await repository.getAsset("sound"))?.place, (await repository.getAsset("theirs"))?.place]).toEqual([place, undefined, undefined]);
  });
});
