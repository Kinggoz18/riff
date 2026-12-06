import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_BUDGET } from "@riff/core";
import { openLocal } from "../runtime.js";
import { cleanupRecastIntermediates, cleanupTerminalJob, sweepTerminalJobs } from "./cleanup.js";
import { SqliteArtifactRows } from "../artifacts/sqlite-rows.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), "riff-cleanup-"));
  dirs.push(dir);
  mkdirSync(join(dir, "files"), { recursive: true });
  mkdirSync(join(dir, "tmp"), { recursive: true });
  writeFileSync(join(dir, "secret.key"), randomBytes(32));
  return dir;
}

async function* bytes(): AsyncGenerator<Uint8Array> {
  yield new Uint8Array([1, 2, 3]);
}

describe("job tmp cleanup", () => {
  it("releases held units and removes storage tmp for a finished job", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    const job = await s.jobQueue.enqueue({ ownerId: "local", kind: "video", payload: { prompt: "x" } });
    await s.ledger.reserve({ jobId: job.id, projectId: null, caps: DEFAULT_BUDGET });
    await s.ledger.reserve({ jobId: job.id, projectId: null, kind: "retry", caps: DEFAULT_BUDGET });
    const key = `tmp/${job.id.toLowerCase()}/vision/frame.png`;
    await s.getStorage().put(key, bytes(), { contentType: "image/png" });
    const claimed = await s.jobQueue.claim({ kinds: ["video"] });
    await s.jobQueue.fail(claimed!.id, claimed!.claimToken, { code: "timeout", message: "The job failed.", hint: "Try again." }, { retry: false });
    const out = await cleanupTerminalJob({ jobId: job.id, ledger: s.ledger, storage: s.getStorage(), dataDir });
    expect(out.released).toBe(2);
    expect(out.removed).toBe(1);
    expect(await s.ledger.listHeld()).toEqual([]);
    expect(await s.getStorage().head(key)).toBeNull();
    expect((await s.getStorage().list("tmp/")).items).toEqual([]);
    s.db.close();
  });

  it("sweep leaves live tmp and removes finished leftovers", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    const live = await s.jobQueue.enqueue({ ownerId: "local", kind: "video", payload: { prompt: "live" } });
    const done = await s.jobQueue.enqueue({ ownerId: "local", kind: "image", payload: { prompt: "done" } });
    await s.ledger.reserve({ jobId: live.id, projectId: null, caps: DEFAULT_BUDGET });
    await s.ledger.reserve({ jobId: done.id, projectId: null, caps: DEFAULT_BUDGET });
    const liveKey = `tmp/${live.id.toLowerCase()}/prepared.mp4`;
    const doneKey = `tmp/${done.id.toLowerCase()}/vision/a.png`;
    await s.getStorage().put(liveKey, bytes(), { contentType: "video/mp4" });
    await s.getStorage().put(doneKey, bytes(), { contentType: "image/png" });
    const claimed = await s.jobQueue.claim({ kinds: ["image"] });
    await s.jobQueue.fail(claimed!.id, claimed!.claimToken, { code: "timeout", message: "The job failed.", hint: "Try again." }, { retry: false });
    const out = await sweepTerminalJobs({ ledger: s.ledger, queue: s.jobQueue, storage: s.getStorage(), dataDir });
    expect(out.released).toBe(1);
    expect(await s.getStorage().head(liveKey)).not.toBeNull();
    expect(await s.getStorage().head(doneKey)).toBeNull();
    expect(await s.ledger.openCount({ jobId: live.id, kind: "call" })).toBe(1);
    expect(await s.ledger.openCount({ jobId: done.id, kind: "call" })).toBe(0);
    const leftover = await sweepTerminalJobs({ ledger: s.ledger, queue: s.jobQueue, storage: s.getStorage(), dataDir });
    expect(leftover.removed).toBe(0);
    expect((await s.getStorage().list("tmp/")).items.map((row) => row.key)).toEqual([liveKey]);
    s.db.close();
  });

  it("removes Recast stage files after HD succeeds and keeps outputs", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    const artifacts = s.getArtifacts();
    const draft = await s.jobQueue.enqueue({ ownerId: "local", kind: "recast", payload: { quality: "draft" } });
    const draftClaim = await s.jobQueue.claim({ kinds: ["recast"] });
    const put = (n: number, kind: "video" | "depth" | "audio", inputs: Record<string, unknown>, jobId: string) =>
      artifacts.put(new Uint8Array([n, n, n]), { kind, contentType: "video/mp4", inputs: inputs as never, jobId });
    const prepared = await put(1, "video", { sourceAssetId: "a", fps: 24, longSide: 640 }, draft.id);
    const guide = await put(2, "video", { guide: true }, draft.id);
    const depth = await put(3, "depth" as never, {}, draft.id);
    const shared = await put(4, "audio" as never, { mix: "original" }, draft.id);
    const output = await put(5, "video", { recast: true }, draft.id);
    await s.jobQueue.complete(draft.id, draftClaim!.claimToken, { draftSha256: output.sha256 });
    await put(4, "audio" as never, { mix: "original" }, "other-job");
    const hd = await s.jobQueue.enqueue({ ownerId: "local", kind: "recast", payload: { quality: "final", draftSha256: output.sha256 } });
    const hdClaim = await s.jobQueue.claim({ kinds: ["recast"] });
    const mask = await put(6, "depth" as never, {}, hd.id);
    const finalOut = await put(7, "video", { export: true }, hd.id);
    const done = await s.jobQueue.complete(hd.id, hdClaim!.claimToken, { draftSha256: output.sha256, finalSha256: finalOut.sha256 });
    const rows = new SqliteArtifactRows(s.db);
    const out = await cleanupRecastIntermediates({ job: done, queue: s.jobQueue, rows, storage: s.getStorage() });
    expect(out.removed).toBe(4);
    for (const gone of [prepared, guide, depth, mask]) {
      expect(await rows.get(gone.sha256)).toBeNull();
      expect(await s.getStorage().head(gone.storageKey)).toBeNull();
    }
    for (const kept of [shared, output, finalOut]) {
      expect(await rows.get(kept.sha256)).not.toBeNull();
      expect(await s.getStorage().head(kept.storageKey)).not.toBeNull();
    }
    s.db.close();
  });

  it("leaves Recast stage files when the run is a draft", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    const job = await s.jobQueue.enqueue({ ownerId: "local", kind: "recast", payload: { quality: "draft" } });
    const claim = await s.jobQueue.claim({ kinds: ["recast"] });
    const art = await s.getArtifacts().put(new Uint8Array([9]), { kind: "video", contentType: "video/mp4", inputs: { guide: true }, jobId: job.id });
    const done = await s.jobQueue.complete(job.id, claim!.claimToken, {});
    const out = await cleanupRecastIntermediates({ job: done, queue: s.jobQueue, rows: new SqliteArtifactRows(s.db), storage: s.getStorage() });
    expect(out.removed).toBe(0);
    expect(await s.getStorage().head(art.storageKey)).not.toBeNull();
    s.db.close();
  });
});
