import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { picksForTier, QA_TAG_SYSTEM, resolveRole } from "@riff/core";
import { createFakeProvider, fakeStillBytes } from "@riff/core/testing";
import { enqueueTagJob } from "../../jobs/tag-api.js";
import { SqliteTagStore } from "../../qa/tags.js";
import { openLocal } from "../../runtime.js";
import { resetWorkerForTests } from "../loop.js";
import { clearHandlers } from "../registry.js";
import { createTagHandler } from "./tag.js";

const dirs: string[] = [];
afterEach(async () => {
  resetWorkerForTests();
  clearHandlers();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), "riff-tag-"));
  dirs.push(dir);
  mkdirSync(join(dir, "files"), { recursive: true });
  mkdirSync(join(dir, "tmp"), { recursive: true });
  writeFileSync(join(dir, "secret.key"), randomBytes(32));
  return dir;
}

describe("tag handler", () => {
  it("writes scripted tags from the fake describe call", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("replicate", Buffer.from("fake-token"));
    const roles = picksForTier("medium");
    s.settings.set("modelRoles", roles);
    const pick = resolveRole(roles, "describe");
    const still = fakeStillBytes();
    await s.getStorage().put(
      "assets/local/ast_still/original.png",
      (async function* () {
        yield still;
      })(),
      { contentType: "image/png" },
    );
    await s.repository.saveAsset({
      id: "ast_still",
      ownerId: "local",
      kind: "image",
      source: "generated",
      storageKey: "assets/local/ast_still/original.png",
      contentType: "image/png",
      bytes: still.byteLength,
      width: 8,
      height: 8,
      durationSec: null,
      posterKey: null,
      createdAt: new Date().toISOString(),
    });
    await s.repository.saveGeneration({
      id: "gen_still",
      ownerId: "local",
      kind: "image",
      prompt: `${QA_TAG_SYSTEM}\na paper boat`,
      model: pick.id,
      params: {},
      references: [],
      jobId: "job_image",
      outputAssetId: "ast_still",
      seed: null,
      createdAt: new Date().toISOString(),
    });
    const tags = new SqliteTagStore(s.db);
    const client = createFakeProvider({ kind: "replicate" });
    const handle = createTagHandler(() => ({
      queue: s.jobQueue,
      settings: s.settings,
      secrets: s.secrets,
      storage: s.getStorage(),
      repository: s.repository,
      usage: s.usage,
      ledger: s.ledger,
      log: s.log,
      tags,
      dataDir,
      clock: { now: () => Date.now() },
      clientFor: () => ({ client, pick }),
    }));
    const job = await enqueueTagJob({
      ownerId: "local",
      queue: s.jobQueue,
      assetId: "ast_still",
      generationId: "gen_still",
      mediaKind: "image",
    });
    const claimed = await s.jobQueue.claim({ kinds: ["tag"] });
    expect(claimed?.id).toBe(job.id);
    const result = (await handle(
      claimed!,
      {
        queue: s.jobQueue,
        heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
          s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
      },
      new AbortController().signal,
    )) as { tags: string[] };
    expect(result.tags).toEqual(["rain", "boat", "neon"]);
    expect(await tags.listForAsset("ast_still")).toEqual(["boat", "neon", "rain"]);
    s.db.close();
  }, 60_000);

  it("sends one call for a batch and re-enqueues stills the reply missed", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("replicate", Buffer.from("fake-token"));
    const roles = picksForTier("medium");
    s.settings.set("modelRoles", roles);
    const pick = resolveRole(roles, "describe");
    const still = fakeStillBytes();
    for (const id of ["ast_a", "ast_b"]) {
      await s.getStorage().put(`assets/local/${id}/original.png`, (async function* () { yield still; })(), { contentType: "image/png" });
      await s.repository.saveAsset({ id, ownerId: "local", kind: "image", source: "generated", storageKey: `assets/local/${id}/original.png`, contentType: "image/png", bytes: still.byteLength, width: 8, height: 8, durationSec: null, posterKey: null, createdAt: new Date().toISOString() });
    }
    const client = createFakeProvider({ kind: "replicate" });
    let calls = 0;
    const submit = client.submit;
    client.submit = async (body, signal) => { calls += 1; return submit(body, signal); };
    const tags = new SqliteTagStore(s.db);
    const handle = createTagHandler(() => ({ queue: s.jobQueue, settings: s.settings, secrets: s.secrets, storage: s.getStorage(), repository: s.repository, usage: s.usage, ledger: s.ledger, log: s.log, tags, dataDir, clock: { now: () => Date.now() }, clientFor: () => ({ client, pick }) }));
    await enqueueTagJob({ ownerId: "local", queue: s.jobQueue, assetId: "ast_a", assetIds: ["ast_a", "ast_b"], generationId: null, mediaKind: "image" });
    const claimed = (await s.jobQueue.claim({ kinds: ["tag"] }))!;
    await handle(claimed, { queue: s.jobQueue, heartbeat: (u?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) => s.jobQueue.heartbeat(claimed.id, claimed.claimToken, u) }, new AbortController().signal);
    expect(calls).toBe(1);
    const queued = (await s.jobQueue.list({ ownerId: "local", kind: ["tag"], status: ["queued"] })).items;
    expect(queued.map((j) => (j.payload as { assetId: string }).assetId).sort()).toEqual(["ast_a", "ast_b"]);
    expect(queued.every((j) => !(j.payload as { assetIds?: string[] }).assetIds)).toBe(true);
    s.db.close();
  }, 60_000);
});

