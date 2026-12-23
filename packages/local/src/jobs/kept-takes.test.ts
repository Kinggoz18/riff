import { expect, it } from "vitest";
import { withKeptFiles } from "./kept-takes.js";

const repository = { getAsset: async (id: string) => (id.startsWith("here") ? ({ id, ownerId: "me", name: id === "here1" ? "Morning" : null } as never) : null) };

it("leaves out a finished take whose files are gone, and keeps everything else as it is", async () => {
  const jobs = ([
    { id: "clip", status: "succeeded", result: { assetId: "here1" } },
    { id: "clip in Trash", status: "succeeded", result: { assetId: "gone1" } },
    { id: "picture in Trash", status: "succeeded", result: { assetIds: ["gone2"] } },
    { id: "set", status: "succeeded", result: { assetIds: ["gone3", "here2"], generationId: "g" } },
    { id: "working", status: "running", result: null },
    { id: "failed", status: "failed", result: null },
  ] as Array<{ id: string; status: string; result: unknown }>).map((job) => ({ ...job, ownerId: "me" }));
  const kept = await withKeptFiles(jobs, repository);
  expect(kept.map((job) => job.id)).toEqual(["clip", "set", "working", "failed"]);
  expect(kept.map((job) => job.displayName)).toEqual(["Morning", undefined, undefined, undefined]);
  expect(kept[1]!.result).toEqual({ assetIds: ["here2"], generationId: "g" });
  expect(jobs[3]!.result).toEqual({ assetIds: ["gone3", "here2"], generationId: "g" });
  // Never by a file that is someone else's.
  expect(await withKeptFiles([{ ...jobs[0]!, ownerId: "you" }], repository)).toEqual([]);
});
