import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { openLocal } from "../../runtime.js";
import { resolveFfmpeg } from "../../ffmpeg/bin.js";
import { enqueueEditorSaveClip } from "../../jobs/editor-api.js";
import { listMotionClips } from "../../jobs/library-api.js";
import { createTrimHandler } from "./trim.js";
import { resetWorkerForTests } from "../loop.js";
import { clearHandlers } from "../registry.js";

const dirs: string[] = [];
afterEach(async () => {
  resetWorkerForTests();
  clearHandlers();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), "riff-trim-h-"));
  dirs.push(dir);
  mkdirSync(join(dir, "files"), { recursive: true });
  mkdirSync(join(dir, "tmp"), { recursive: true });
  writeFileSync(join(dir, "secret.key"), randomBytes(32));
  return dir;
}

function makeClip(dir: string, name: string): string {
  const dest = join(dir, name);
  const made = spawnSync(
    resolveFfmpeg(),
    ["-y", "-f", "lavfi", "-i", "testsrc=duration=1:size=64x64:rate=25", "-pix_fmt", "yuv420p", dest],
    { encoding: "utf8", timeout: 20_000 },
  );
  expect(made.status, made.stderr).toBe(0);
  return dest;
}

const NOW = "2026-01-01T00:00:00.000Z";

describe("trim handler", () => {
  it("save trimmed clip writes a library row", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    const file = makeClip(dataDir, "src.mp4");
    const { readFileChunks } = await import("../../ffmpeg/files.js");
    const key = "assets/local/ast_src/original.mp4";
    const info = await s.getStorage().put(key, readFileChunks(file), { contentType: "video/mp4" });
    await s.repository.saveAsset({
      id: "ast_src",
      ownerId: "local",
      kind: "video",
      source: "generated",
      storageKey: key,
      contentType: "video/mp4",
      bytes: info.bytes,
      width: 64,
      height: 64,
      durationSec: 1,
      posterKey: null,
      createdAt: NOW,
    });
    await s.repository.saveProject({
      id: "prj_short",
      ownerId: "local",
      title: "Short",
      aspectRatio: "16:9",
      world: { logline: "", story: "", scene: null, format: null, shots: [] },
      createdAt: NOW,
      updatedAt: NOW,
    });
    await s.repository.saveGeneration({
      id: "gen_src",
      ownerId: "local",
      kind: "video",
      prompt: "walk",
      model: "fake",
      params: { quality: "draft" },
      references: [],
      jobId: null,
      outputAssetId: "ast_src",
      seed: null,
      createdAt: NOW,
    });
    await s.repository.insertShot({
      id: "sht_a",
      projectId: "prj_short",
      index: 0,
      title: "Shot 1",
      prompt: "walk",
      durationSec: 1,
      cameraPresetId: null,
      stylePresetId: null,
      startFrom: "blank",
      startImageAssetId: null,
      mood: "",
      lighting: "",
      framing: "",
      cut: "hard",
      references: [],
      latestGenerationId: "gen_src",
      trimInMs: 0,
      trimOutMs: 400,
      createdAt: NOW,
      updatedAt: NOW,
    });
    await expect(
      enqueueEditorSaveClip({
        ownerId: "local",
        groupId: "group_1",
        shotId: "sht_a",
        name: "  ",
        queue: s.jobQueue,
        repository: s.repository,
      }),
    ).rejects.toMatchObject({ message: "The clip needs a name." });
    const job = await enqueueEditorSaveClip({
      ownerId: "local",
      groupId: "group_1",
      shotId: "sht_a",
      name: "Rain gutter",
      queue: s.jobQueue,
      repository: s.repository,
    });
    expect(job.kind).toBe("trim");
    const handler = createTrimHandler(() => ({
      storage: s.getStorage(),
      artifacts: s.getArtifacts(),
      repository: s.repository,
      dataDir,
      clock: { now: () => Date.now() },
    }));
    const claimed = await s.jobQueue.claim({ kinds: ["trim"] });
    expect(claimed).toBeTruthy();
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    const result = (await handler(claimed!, ctx, new AbortController().signal)) as { assetId: string; referenceId: string };
    expect(result.referenceId).toMatch(/^ref_/);
    const clips = await listMotionClips({ ownerId: "local", repository: s.repository });
    expect(clips.items.some((row) => row.name === "Rain gutter" && row.assetId === result.assetId)).toBe(true);
    const asset = await s.repository.getAsset(result.assetId);
    expect(asset?.kind).toBe("video");
    expect(asset?.source).toBe("export");
    s.db.close();
  }, 45_000);
});
