import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { emptyVideoPayload } from "@riff/core";
import { openLocal } from "../runtime.js";
import { keepTake, useTake } from "./keep.js";
import { SqliteQaStore } from "./store.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), "riff-keep-"));
  dirs.push(dir);
  mkdirSync(join(dir, "files"), { recursive: true });
  writeFileSync(join(dir, "secret.key"), randomBytes(32));
  return dir;
}

describe("useTake", () => {
  it("approves a joined cut by its immutable artifact with no new work", async () => {
    const s = openLocal({ dataDir: tmp(), start: false });
    const job = await s.jobQueue.enqueue({ ownerId: "local", kind: "stitch", payload: { projectId: "project", shotIds: [], faststart: true } });
    const claim = await s.jobQueue.claim({ kinds: ["stitch"] });
    const sha = "c".repeat(64);
    await s.jobQueue.complete(job.id, claim!.claimToken, { assetId: "cut", artifactSha256: sha });
    await useTake({ ownerId: "local", jobId: job.id, queue: s.jobQueue, qa: s.qa, log: s.log });
    expect(await s.qa.takeApproved(job.id, sha)).toBe(true);
    expect((await s.jobQueue.list({ ownerId: "local" }, { limit: 20 })).items).toHaveLength(1);
    s.db.close();
  });
  it("approves without enqueueing a new job", async () => {
    const s = openLocal({ dataDir: tmp(), start: false });
    const job = await s.jobQueue.enqueue({
      ownerId: "local",
      kind: "video",
      payload: { ...emptyVideoPayload(), prompt: "walk" },
    });
    const claimed = await s.jobQueue.claim({ kinds: ["video"] });
    expect(claimed).toBeTruthy();
    await s.jobQueue.complete(job.id, claimed!.claimToken, { generationId: "gen_take", artifactSha256: "a".repeat(64) });
    const qa = new SqliteQaStore(s.db);
    await qa.save({
      id: "qa_take",
      generationId: "gen_take",
      shotId: null,
      take: 1,
      identity: 69,
      style: 69,
      motion: 50,
      status: "fail",
      jobId: job.id,
      createdAt: qa.now(),
    });
    const kept = await keepTake({ ownerId: "local", jobId: job.id, queue: s.jobQueue, qa, log: s.log });
    expect(kept.status).toBe("held");
    expect((await qa.latestForGeneration("gen_take"))?.status).toBe("held");
    const used = await useTake({ ownerId: "local", jobId: job.id, queue: s.jobQueue, qa, log: s.log });
    expect(used.status).toBe("approved");
    expect(used.generationId).toBe("gen_take");
    expect((await qa.latestForGeneration("gen_take"))?.status).toBe("approved");
    const listed = await s.jobQueue.list({ ownerId: "local", kind: ["video"] }, { limit: 20 });
    expect(listed.items).toHaveLength(1);
    s.db.close();
  });
});

it("persists approval of an unscored artifact without inventing a score or job", async () => {
  const dataDir = tmp();
  const services = openLocal({ dataDir, start: false });
  const job = await services.jobQueue.enqueue({ ownerId: "local", kind: "video", payload: { ...emptyVideoPayload(), prompt: "walk" } });
  const claim = await services.jobQueue.claim({ kinds: ["video"] });
  const sha = "b".repeat(64);
  await services.jobQueue.complete(job.id, claim!.claimToken, { generationId: "gen_unscored", artifactSha256: sha });
  await useTake({ ownerId: "local", jobId: job.id, queue: services.jobQueue, qa: services.qa, log: services.log });
  expect(await services.qa.latestForGeneration("gen_unscored")).toBeNull();
  expect(await new SqliteQaStore(services.db).takeApproved(job.id, sha)).toBe(true);
  expect(await new SqliteQaStore(services.db).takeApproved(job.id, "changed")).toBe(false);
  expect((await services.jobQueue.list({ ownerId: "local" }, { limit: 20 })).items).toHaveLength(1);
  services.db.close();
});
