import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureEditorSequence } from "../jobs/sequence-api.js";
import { fileURLToPath } from "node:url";
import { readdirSync, readFileSync, mkdtempSync, rmSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isRiffError } from "@riff/core";
import { repositoryContract } from "@riff/core/contracts";
import { openDatabase } from "../db/database.js";
import { migrate } from "../db/migrate.js";
import { SqliteRepository } from "./sqlite-repository.js";

const defaultMigrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));

const t = { describe, it, beforeEach, afterEach };

repositoryContract(t, async () => {
  const db = openDatabase(":memory:");
  migrate(db);
  return { impl: new SqliteRepository(db), cleanup: () => { db.close(); } };
});

function applyUpTo(db: ReturnType<typeof openDatabase>, max: number): void {
  const files = readdirSync(defaultMigrationsDir)
    .filter((f) => /^\d{4}_.+\.sql$/.test(f))
    .sort();
  const applied = Number(db.pragma("user_version", { simple: true }));
  for (const file of files) {
    const n = Number(file.slice(0, 4));
    if (!Number.isInteger(n) || n <= applied || n > max) continue;
    const sql = readFileSync(`${defaultMigrationsDir}/${file}`, "utf8");
    const apply = db.transaction(() => {
      db.exec(sql);
      db.pragma(`user_version = ${n}`);
    });
    apply();
  }
}

describe("editor trim columns", () => {
  it("existing shot rows default trim_in_ms to 0", async () => {
    const db = openDatabase(":memory:");
    applyUpTo(db, 7);
    db.exec(`
      INSERT INTO projects (id, owner_id, title, aspect_ratio, created_at, updated_at, world_json)
      VALUES ('p1', 'u1', 'A', '16:9', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', '{}');
      INSERT INTO shots (id, project_id, idx, title, prompt, duration_sec, start_from, references_json, created_at, updated_at)
      VALUES ('sht_old', 'p1', 0, 'Shot 1', 'boat', 4, 'blank', '[]', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
    `);
    migrate(db);
    const repo = new SqliteRepository(db);
    const shot = await repo.getShot("sht_old");
    expect(shot?.trimInMs).toBe(0);
    expect(shot?.trimOutMs).toBeNull();
    db.close();
  });

  it("trim out before in is invalid", async () => {
    const db = openDatabase(":memory:");
    migrate(db);
    const repo = new SqliteRepository(db);
    await repo.saveProject({
      id: "p1",
      ownerId: "u1",
      title: "A",
      aspectRatio: "16:9",
      world: { logline: "", story: "", scene: null, format: null, shots: [] },
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    await repo.insertShot({
      id: "sht_a",
      projectId: "p1",
      index: 0,
      title: "Shot 1",
      prompt: "boat",
      durationSec: 4,
      cameraPresetId: null,
      stylePresetId: null,
      startFrom: "blank",
      startImageAssetId: null,
      mood: "",
      lighting: "",
      framing: "",
      cut: "continue",
      references: [],
      latestGenerationId: null,
      trimInMs: 0,
      trimOutMs: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    try {
      await repo.updateShot("sht_a", { trimInMs: 900, trimOutMs: 100 });
      throw new Error("expected invalid_input");
    } catch (e) {
      expect(isRiffError(e, "invalid_input")).toBe(true);
      if (isRiffError(e, "invalid_input")) {
        expect(e.message).toBe("The out point is before the in point.");
      }
    }
    db.close();
  });
});


it("maps version14 shot ranges once without rewriting authored rows", async () => {
  const db = openDatabase(":memory:");
  applyUpTo(db, 14);
  db.exec(`INSERT INTO projects (id, owner_id, title, aspect_ratio, created_at, updated_at, world_json)
    VALUES ('legacy', 'u1', 'A', '16:9', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', '{}');
    INSERT INTO shots (id, project_id, idx, title, prompt, duration_sec, start_from, references_json, trim_in_ms, trim_out_ms, created_at, updated_at)
    VALUES ('legacy-shot', 'legacy', 0, 'First', 'Walk', 4, 'blank', '[]', 800, 3000, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');`);
  migrate(db);
  const repository = new SqliteRepository(db);
  const before = await repository.getShot("legacy-shot");
  const first = await ensureEditorSequence({ ownerId: "u1", projectId: "legacy", repository });
  expect(first.clips[0]).toMatchObject({ id: "legacy-shot", shotId: "legacy-shot", trimInMs: 800, trimOutMs: 3000 });
  await repository.changeSequence("u1", "legacy", first.revision, { action: "remove", clipId: "legacy-shot" });
  expect((await ensureEditorSequence({ ownerId: "u1", projectId: "legacy", repository })).clips).toEqual([]);
  expect(await repository.getShot("legacy-shot")).toEqual(before);
  db.close();
});

it("observes another connection's revision and reset epoch, retaining history after reopen", async () => {
  const dir = mkdtempSync(join(tmpdir(), "riff-sequence-db-"));
  const file = join(dir, "riff.db");
  const db = openDatabase(file); migrate(db);
  const otherDb = openDatabase(file); migrate(otherDb);
  try {
    const a = new SqliteRepository(db); const b = new SqliteRepository(otherDb);
    const now = "2026-01-01T00:00:00.000Z";
    await a.saveProject({ id: "p", ownerId: "u", title: "A", aspectRatio: "16:9", world: { logline: "", story: "", scene: null, format: null, shots: [] }, createdAt: now, updatedAt: now });
    await a.insertShot({ id: "s", projectId: "p", index: 0, title: "S", prompt: "Walk", durationSec: 4, startFrom: "blank", startImageAssetId: null, cameraPresetId: null, stylePresetId: null, mood: "", lighting: "", framing: "", cut: "hard", references: [], latestGenerationId: null, trimInMs: 0, trimOutMs: null, createdAt: now, updatedAt: now });
    const clip = { id: "first", shotId: "s", generationId: null, assetId: null, title: "S", sourceDurationMs: 4000, trimInMs: 0, trimOutMs: null };
    await a.initializeSequence("u", "p", [clip]);
    expect((await b.getSequence("u", "p"))?.clips[0]?.id).toBe("first");
    await a.resetSequence("u", "p"); await a.initializeSequence("u", "p", [{ ...clip, id: "replacement" }]);
    expect((await b.getSequence("u", "p"))?.clips[0]?.id).toBe("replacement");
    const state = await a.changeSequence("u", "p", 0, { action: "trim", clipId: "replacement", trimInMs: 100, trimOutMs: 3000 });
    await expect(b.changeSequence("u", "p", 0, { action: "remove", clipId: "replacement" })).rejects.toMatchObject({ code: "conflict" });
    expect(await b.getSequence("u", "p")).toEqual(state);
    const reopened = new SqliteRepository(otherDb);
    const undo = await reopened.changeSequence("u", "p", state.revision, { action: "undo" });
    expect(undo.clips[0]?.trimInMs).toBe(0);
    expect(undo.canRedo).toBe(true);
    expect((await a.getSequence("u", "p"))?.revision).toBe(undo.revision);
  } finally { db.close(); otherDb.close(); rmSync(dir, { recursive: true, force: true }); }
});

it("opens authored storyboard stills as unrendered sequence uses and later follows their video take", async () => {
  const { project, shot } = await import("../../../core/src/contracts/repository.contract.js");
  const db = openDatabase(":memory:"); migrate(db);
  const repository = new SqliteRepository(db);
  try {
    await repository.saveProject(project("story", "u1"));
    const now = "2026-01-01T00:00:00.000Z";
    await repository.saveAsset({ id: "panel", ownerId: "u1", kind: "image", source: "generated", storageKey: "assets/u1/panel/original.png", contentType: "image/png", bytes: 10, width: 16, height: 9, durationSec: null, posterKey: null, createdAt: now });
    await repository.saveGeneration({ id: "sheet", ownerId: "u1", kind: "image", prompt: "sheet", model: "fake", params: {}, references: [], jobId: null, outputAssetId: "panel", seed: null, createdAt: now });
    await repository.insertShot(shot("authored", "story", 0, { latestGenerationId: "sheet", startFrom: "image", startImageAssetId: "panel" }));
    const mapped = await ensureEditorSequence({ ownerId: "u1", projectId: "story", repository });
    expect(mapped.clips[0]).toMatchObject({ id: "authored", assetId: null, generationId: null, sourceDurationMs: 4000 });
    await repository.saveAsset({ id: "video", ownerId: "u1", kind: "video", source: "generated", storageKey: "assets/u1/video/original.mp4", contentType: "video/mp4", bytes: 10, width: 16, height: 9, durationSec: 2, posterKey: null, createdAt: now });
    await repository.saveGeneration({ id: "take", ownerId: "u1", kind: "video", prompt: "walk", model: "fake", params: {}, references: [], jobId: null, outputAssetId: "video", seed: null, createdAt: now });
    await repository.updateShot("authored", { latestGenerationId: "take" });
    expect((await repository.getSequence("u1", "story"))?.clips[0]).toMatchObject({ assetId: "video", generationId: "take", sourceDurationMs: 2000 });
    expect((await repository.getShot("authored"))?.startImageAssetId).toBe("panel");
  } finally { db.close(); }
});

it("persists canvas and unified undo history across CAS, reload and old stored clip arrays", async () => {
  const db = openDatabase(":memory:"); migrate(db);
  try {
    const repository = new SqliteRepository(db);
    const now = "2026-01-01T00:00:00.000Z";
    await repository.saveProject({ id: "canvas", ownerId: "u", title: "A", aspectRatio: "16:9", world: { logline: "", story: "", scene: null, format: null, shots: [] }, createdAt: now, updatedAt: now });
    await repository.initializeSequence("u", "canvas", []);
    db.prepare("UPDATE project_sequences SET state_json = ?, revision = 2 WHERE project_id = ?").run(JSON.stringify({ revision: 2, clips: [], past: [[]], future: [[]] }), "canvas");
    const a = new SqliteRepository(db);
    expect((await a.getSequence("u", "canvas"))?.canvas).toBeNull();
    const changed = await a.changeSequence("u", "canvas", 2, { action: "canvas", canvas: { width: 1080, height: 1350, fit: "pad" } });
    await expect(a.changeSequence("u", "canvas", 2, { action: "canvas", canvas: null })).rejects.toMatchObject({ code: "conflict" });
    await expect(a.changeSequence("other", "canvas", 3, { action: "canvas", canvas: null })).rejects.toMatchObject({ code: "not_found" });
    const reopened = new SqliteRepository(db);
    expect(await reopened.getSequence("u", "canvas")).toEqual(changed);
    const undone = await reopened.changeSequence("u", "canvas", changed.revision, { action: "undo" });
    expect(undone.canvas).toBeNull();
    const redone = await new SqliteRepository(db).changeSequence("u", "canvas", undone.revision, { action: "redo" });
    expect(redone.canvas).toEqual(changed.canvas);
    const stored = JSON.parse((db.prepare("SELECT state_json FROM project_sequences WHERE project_id = ?").get("canvas") as { state_json: string }).state_json);
    expect(stored.past.every((value: unknown) => value !== null && typeof value === "object" && !Array.isArray(value) && "canvas" in value && "clips" in value)).toBe(true);
    expect(stored.future).toEqual([]);
  } finally { db.close(); }
});
