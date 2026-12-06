import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { emptyVideoPayload, type QaPayload } from "@riff/core";
import { openLocal } from "../runtime.js";
import { enqueueQaJob, retryQaJob } from "./qa-api.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), "riff-qa-api-"));
  dirs.push(dir);
  mkdirSync(join(dir, "files"), { recursive: true });
  writeFileSync(join(dir, "secret.key"), randomBytes(32));
  return dir;
}

describe("retryQaJob", () => {
  it("failed QA exposes error and score-only retry", async () => {
    const s = openLocal({ dataDir: tmp(), start: false });
    const video = await s.jobQueue.enqueue({
      ownerId: "local",
      kind: "video",
      payload: {
        ...emptyVideoPayload(),
        prompt: "walk",
        references: [{ source: { type: "reference", id: "ref_1" }, role: "identity", strength: 0.8 }],
      },
    });
    const claimedVideo = await s.jobQueue.claim({ kinds: ["video"] });
    await s.jobQueue.complete(video.id, claimedVideo!.claimToken, {
      generationId: "gen_score",
      assetId: "ast_clip",
      artifactSha256: "a".repeat(64),
    });
    const first = await enqueueQaJob({
      ownerId: "local",
      queue: s.jobQueue,
      generationId: "gen_score",
      assetId: "ast_clip",
      shotId: null,
      take: 1,
      sourceJobId: video.id,
    });
    const claimedQa = await s.jobQueue.claim({ kinds: ["qa"] });
    await s.jobQueue.fail(
      first.id,
      claimedQa!.claimToken,
      { code: "internal", message: "The score could not be read.", hint: "Score this take again." },
      { retry: false },
    );
    const retry = await retryQaJob({ ownerId: "local", jobId: video.id, queue: s.jobQueue });
    expect(retry.kind).toBe("qa");
    expect(retry.id).not.toBe(first.id);
    expect(retry.idempotencyKey).toBe("qa:gen_score:1:r2");
    expect((retry.payload as QaPayload).generationId).toBe("gen_score");
    expect((retry.payload as QaPayload).assetId).toBe("ast_clip");
    expect((retry.payload as QaPayload).sourceJobId).toBe(video.id);
    const videos = await s.jobQueue.list({ ownerId: "local", kind: ["video"] }, { limit: 20 });
    expect(videos.items).toHaveLength(1);
    const again = await retryQaJob({ ownerId: "local", jobId: video.id, queue: s.jobQueue });
    expect(again.id).toBe(retry.id);
    s.db.close();
  });
});
