import { expect, it, vi } from "vitest";
import { picksForTier, type IdentityMap, type Job, type Repository, type Storage } from "@riff/core";
import { enqueueRecastTailor } from "./recast-pairing.js";

const map = { characters: [{ key: "a", name: "Ada", embeddings: [[1, 0]], references: [] }, { key: "b", name: "Bo", embeddings: [[0, 1]], references: [] }], bindings: [], analysis: { persons: [] } } as unknown as IdentityMap;
let room = 300;
vi.mock("./input-review.js", () => ({ reviewVideoPiecePlan: vi.fn(async () => ({ identityMap: map, piecePlan: { durationSec: 10, pieces: [] }, provider: "fal", model: "fal-ai/kling-video/o3/standard/video-to-video/edit", version: null })) }));
vi.mock("../person-track/requests.js", () => ({ recastTakeRoom: vi.fn(async () => ({ room, limit: 2500, words: "RIFF WORDS" })) }));
vi.mock("../provider/for-role.js", () => ({ clientForRole: () => ({ client: {}, pick: { provider: "fal", id: "x" } }) }));
vi.mock("@riff/core", async (original) => ({ ...(await original<typeof import("@riff/core")>()), loadRoleModel: vi.fn(async () => ({ schema: null })) }));
const queued: Array<{ payload: unknown }> = [];
vi.mock("./plan-api.js", () => ({ enqueueTailorJob: vi.fn(async (opts: { tailor: unknown; prompt: string }) => { queued.push({ payload: opts }); return { id: "job_tailor" } as Job; }) }));

const repository = { getAsset: async (id: string) => (id === "clip" ? { id, ownerId: "local", durationSec: 10, storageKey: id } : null), getAvatar: async () => null, getReference: async () => null } as unknown as Repository;
const base = { ownerId: "local", projectId: "prj", groupId: "g", sourceAssetId: "clip", references: [], take: { roles: picksForTier("medium"), getKey: () => "k" }, queue: {} as never, settings: {} as never, secrets: {} as never, repository, storage: {} as Storage, dataDir: "/tmp/x", hash: (() => ({})) as never };

it("Tailor is queued with the take's own room and Riff's words for the tightest piece, and the cast's names", async () => {
  room = 300; queued.length = 0;
  await expect(enqueueRecastTailor({ ...base, prompt: "w".repeat(400) })).resolves.toMatchObject({ id: "job_tailor" });
  expect(queued[0]!.payload).toMatchObject({ prompt: "w".repeat(400), tailor: { riffWords: "RIFF WORDS", maxChars: 300, castNames: ["Ada", "Bo"] } });
});

it("Tailor is not offered for a direction that fits, a clip with no room, or another person's clip", async () => {
  queued.length = 0;
  room = 300;
  await expect(enqueueRecastTailor({ ...base, prompt: "w".repeat(300) })).rejects.toMatchObject({ message: "Your direction already fits." });
  room = 0;
  await expect(enqueueRecastTailor({ ...base, prompt: "w".repeat(400) })).rejects.toMatchObject({ message: "This clip has more cuts than this Recast model has room for." });
  room = 300;
  await expect(enqueueRecastTailor({ ...base, sourceAssetId: "other", prompt: "w".repeat(400) })).rejects.toMatchObject({ message: "The source clip was not found." });
  await expect(enqueueRecastTailor({ ...base, prompt: "  " })).rejects.toMatchObject({ message: "Write your direction first." });
  expect(queued).toHaveLength(0);
});
