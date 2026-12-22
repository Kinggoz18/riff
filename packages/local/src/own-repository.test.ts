import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ONLINE, picksForTier, type Asset, type ReferenceUse, type Shot } from "@riff/core";
import { fakeStillBytes } from "@riff/core/testing";
import { nodeSha256 } from "./hash.js";
import { enqueuePlanJob, patchPlannerShot } from "./jobs/plan-api.js";
import { addPlannerShot, setPlannerDefaults } from "./jobs/shot-authoring.js";
import { ownRepository, runAsOwner, scopedOwner } from "./own-repository.js";
import { openLocal } from "./runtime.js";
import { resolveReferenceUrls } from "./worker/handlers/input-urls.js";
import { resetWorkerForTests } from "./worker/loop.js";
import { clearHandlers } from "./worker/registry.js";

const NOW = "2027-01-01T00:00:00.000Z";
const dirs: string[] = [];
afterEach(() => { resetWorkerForTests(); clearHandlers(); for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

/** One store with two people in it: Ada, with one of everything, and Ben. */
async function two() {
  const dataDir = mkdtempSync(join(tmpdir(), "riff-own-")); dirs.push(dataDir);
  mkdirSync(join(dataDir, "files")); mkdirSync(join(dataDir, "tmp")); writeFileSync(join(dataDir, "secret.key"), randomBytes(32));
  const s = openLocal({ dataDir, start: false, deployment: ONLINE });
  s.secrets.set("replicate", Buffer.from("fake-token")); s.secrets.set("fal", Buffer.from("fake-token"));
  s.settings.set("modelRoles", picksForTier("medium"));
  async function picture(ownerId: string, id: string) {
    const bytes = fakeStillBytes(), key = `assets/${ownerId}/${id}/original.png`;
    await s.getStorage().put(key, (async function* () { yield bytes; })(), { contentType: "image/png" });
    await s.repository.saveAsset({ id, ownerId, kind: "image", source: "upload", storageKey: key, contentType: "image/png", bytes: bytes.length, width: 64, height: 64, durationSec: null, posterKey: null, createdAt: NOW } as Asset);
  }
  await picture("ada", "ast_ada"); await picture("ben", "ast_ben");
  const shot = await addPlannerShot({ ownerId: "ada", repository: s.repository, prompt: "A lighthouse." });
  await s.repository.saveReference({ id: "ref_ada", ownerId: "ada", kind: "character", name: "Ada's face", notes: "", assetIds: ["ast_ada"], createdAt: NOW, updatedAt: NOW });
  await s.repository.saveAvatar({ id: "avt_ada", ownerId: "ada", name: "Ada", look: "A woman with a lantern.", locked: true, views: [{ id: "view_ada", label: "Front", assetId: "ast_ada", position: 0 }], createdAt: NOW, updatedAt: NOW });
  await s.repository.saveGeneration({ id: "gen_ada", ownerId: "ada", kind: "image", prompt: "A lighthouse.", model: "m", params: {}, references: [], jobId: null, outputAssetId: "ast_ada", seed: null, createdAt: NOW });
  return { s, shot, as: (who: string | null) => ownRepository(s.repository, () => who) };
}

describe("the store as one person sees it", () => {
  it("finds a person's own rows by their ids, and nobody else's, of every kind", async () => {
    const { s, shot, as } = await two();
    const reads = (repo: ReturnType<typeof as>) => Promise.all([repo.getProject(shot.projectId), repo.getShot(shot.id), repo.getAsset("ast_ada"), repo.getReference("ref_ada"), repo.getAvatar("avt_ada"), repo.getGeneration("gen_ada")]);
    expect((await reads(as("ada"))).every(Boolean)).toBe(true);
    expect((await reads(as("ben"))).filter(Boolean)).toEqual([]);
    // Riff's own upkeep acts for nobody in particular, and sees every row.
    expect((await reads(as(null))).every(Boolean)).toBe(true);
    await s.repository.trashAsset("ast_ada", NOW as never);
    expect(await as("ben").getTrashedAsset("ast_ada")).toBeNull();
    expect(await as("ada").getTrashedAsset("ast_ada")).toBeTruthy();
    // Everything else is the store's own, lists included.
    expect((await as("ben").listAssets("ben")).items.map((row) => row.id)).toEqual(["ast_ben"]);
    s.db.close();
  });

  it("is what a job sees while it runs: an id of someone else's in its request attaches nothing", async () => {
    const { s } = await two();
    const uses: ReferenceUse[] = [{ source: { type: "asset", id: "ast_ada" }, role: "identity", strength: 1 }, { source: { type: "reference", id: "ref_ada" }, role: "identity", strength: 1 }, { source: { type: "avatar", id: "avt_ada" }, role: "identity", strength: 1 }];
    // The store a job is given is the runtime's own; whose rows it finds follows the job.
    const urls = () => resolveReferenceUrls({ repository: s.repository, storage: s.getStorage(), uses, cap: 10 });
    expect(scopedOwner()).toBeNull();
    expect(await runAsOwner("ada", urls)).not.toEqual([]);
    expect(await runAsOwner("ben", urls)).toEqual([]);
    expect(await runAsOwner("ben", async () => { await new Promise((done) => setTimeout(done, 1)); return s.repository.getAsset("ast_ben"); })).toBeTruthy();
    s.db.close();
  });
});

describe("what a person saves on a film", () => {
  const theirs: ReferenceUse = { source: { type: "asset", id: "ast_ada" }, role: "identity", strength: 1 };
  const own: ReferenceUse = { source: { type: "asset", id: "ast_ben" }, role: "identity", strength: 1 };

  it("may be their own pictures only, on a shot, on the whole film and in a plan", async () => {
    const { s, as } = await two();
    const repository = as("ben");
    const shot = await addPlannerShot({ ownerId: "ben", repository, prompt: "A boat." });
    const patch = (change: Partial<Shot>) => patchPlannerShot({ ownerId: "ben", shotId: shot.id, patch: change as never, repository });
    for (const change of [{ startFrom: "image", startImageAssetId: "ast_ada" }, { endImageAssetId: "ast_ada" }, { references: [theirs] }, { references: [{ ...theirs, source: { type: "avatar", id: "avt_ada" } }] }] as Array<Partial<Shot>>) {
      await expect(patch(change), JSON.stringify(change)).rejects.toThrow(/was not found/);
    }
    await expect(setPlannerDefaults({ ownerId: "ben", projectId: shot.projectId, references: [theirs], stylePresetId: null, apply: true, repository })).rejects.toThrow("That picture was not found.");
    const plan = (body: object) => enqueuePlanJob({ ownerId: "ben", body: { short: "A boat.", groupId: "group_ben", projectId: shot.projectId, replace: true, ...body }, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository, hash: nodeSha256 });
    // A plan goes on with what is theirs: a picture that is not, like one deleted since, is left out of the request.
    const planned = (await plan({ references: [theirs, own], starts: [theirs] })).payload as { references: ReferenceUse[]; starts?: ReferenceUse[] };
    expect([planned.references, planned.starts]).toEqual([[own], undefined]);
    expect((await s.repository.getShot(shot.id))?.references).toEqual([]);
    expect((await patch({ startFrom: "image", startImageAssetId: "ast_ben", references: [own] })).startImageAssetId).toBe("ast_ben");
    expect((await plan({ references: [own] })).kind).toBe("plan");
    s.db.close();
  });

  it("still changes when a picture it already had was deleted since", async () => {
    const { s, as } = await two();
    const repository = as("ben");
    const shot = await addPlannerShot({ ownerId: "ben", repository, prompt: "A boat." });
    await patchPlannerShot({ ownerId: "ben", shotId: shot.id, patch: { references: [own] }, repository });
    await s.repository.deleteAsset("ast_ben");
    await expect(patchPlannerShot({ ownerId: "ben", shotId: shot.id, patch: { references: [own, { ...own, role: "style" }], prompt: "A boat at dawn." } as never, repository })).resolves.toMatchObject({ prompt: "A boat at dawn." });
    s.db.close();
  });
});
