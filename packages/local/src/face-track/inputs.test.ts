import { afterEach, describe, expect, it, vi } from "vitest";
import type { Repository, Storage } from "@riff/core";
import { trackPrepared } from "../recast/track.js";
import { framesHaveFaces } from "./inputs.js";
import { loadLandmarker } from "./model.js";
import { writeObjectFile } from "../ffmpeg/files.js";

vi.mock("../recast/track.js", () => ({ trackPrepared: vi.fn() }));
vi.mock("./model.js", () => ({ loadLandmarker: vi.fn() }));
vi.mock("../ffmpeg/files.js", () => ({ writeObjectFile: vi.fn(async () => undefined) }));
afterEach(() => vi.resetAllMocks());
const repository = { getAsset: async (id: string) => ({ storageKey: id }) } as Repository;
const storage = {} as Storage;
const base = { repository, storage, dataDir: "/tmp/fixture", tmp: "/tmp/fixture" };

describe("frame face signal", () => {
  it.each([["start", null], [null, "last"]])("detects a person in %s / %s", async (start, last) => {
    const close = vi.fn();
    vi.mocked(loadLandmarker).mockResolvedValue({ detect: async () => [{ x: 0.5, y: 0.5, landmarks: [] }], close });
    expect(await framesHaveFaces({ ...base, assetIds: [start, last] })).toBe(true);
    expect(writeObjectFile).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledOnce();
  });
  it("keeps non-person frames on the ordinary route and checks both frames", async () => {
    vi.mocked(loadLandmarker).mockResolvedValue({ detect: async () => [], close: vi.fn() });
    expect(await framesHaveFaces({ ...base, assetIds: ["start", "last"] })).toBe(false);
    expect(writeObjectFile).toHaveBeenCalledTimes(2);
  });
  it("does not stop the call when local inference is unavailable", async () => {
    vi.mocked(loadLandmarker).mockRejectedValue(new Error("missing local model"));
    expect(await framesHaveFaces({ ...base, assetIds: ["start"] })).toBe(false);
  });
});

it("shares an image face check across storage wrappers for the same repository", async () => {
  const { mediaHaveFaces } = await import("./inputs.js");
  const close = vi.fn();
  vi.mocked(loadLandmarker).mockResolvedValue({ detect: async () => [{ x: 0.5, y: 0.5, landmarks: [] }], close });
  const repo = { getAsset: async () => ({ id: "cached", ownerId: "local", kind: "image", storageKey: "cached", bytes: 1 }) } as unknown as Repository;
  const input = { ...base, repository: repo, assetIds: ["cached"], ownerId: "local" };
  await Promise.all([mediaHaveFaces(input), mediaHaveFaces({ ...input, storage: {} as Storage })]);
  await mediaHaveFaces({ ...input, storage: {} as Storage });
  expect(loadLandmarker).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
});

it("does not inspect another owner's media", async () => {
  const { mediaHaveFaces } = await import("./inputs.js");
  const repo = { getAsset: async () => ({ id: "private", ownerId: "another", kind: "image", storageKey: "private", bytes: 1 }) } as unknown as Repository;
  expect(await mediaHaveFaces({ ...base, repository: repo, assetIds: ["private"], ownerId: "local" })).toBe(false);
  expect(loadLandmarker).not.toHaveBeenCalled();
});


it("uses the existing source tracker once for a cached clip check", async () => {
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { mediaHaveFaces } = await import("./inputs.js");
  const tmp = await mkdtemp(join(tmpdir(), "riff-source-check-"));
  try {
    const repo = { getAsset: async () => ({ id: "source", ownerId: "local", kind: "video", storageKey: "source", bytes: 1 }) } as unknown as Repository;
    vi.mocked(trackPrepared).mockResolvedValue({ faceCount: 1, lostAtSec: null, landmarksPath: "fixture", samples: [] });
    const input = { ...base, repository: repo, assetIds: ["source"], ownerId: "local", tmp };
    expect(await mediaHaveFaces(input)).toBe(true);
    expect(await mediaHaveFaces({ ...input, storage: {} as Storage })).toBe(true);
    expect(trackPrepared).toHaveBeenCalledOnce();
    expect(loadLandmarker).not.toHaveBeenCalled();
  } finally { await rm(tmp, { recursive: true, force: true }); }
});
