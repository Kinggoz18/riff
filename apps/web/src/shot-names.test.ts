import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { Shot } from "@riff/core";

let dataDir: string, app: typeof import("./composition"), s: Awaited<ReturnType<typeof import("./composition")["getServices"]>>;
beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "riff-shot-names-"));
  mkdirSync(join(dataDir, "files")); mkdirSync(join(dataDir, "tmp")); writeFileSync(join(dataDir, "secret.key"), randomBytes(32));
  vi.stubEnv("RIFF_DATA_DIR", dataDir);
  app = await import("./composition"); s = await app.getServices();
});
afterAll(async () => { await s.worker.stop(); vi.unstubAllEnvs(); rmSync(dataDir, { recursive: true, force: true }); });

it("calls a shot the same in the Planner, the Editor and Assets, once shots were added, copied and moved", async () => {
  const { id: projectId } = await app.runPlannerAction({ action: "create-project" } as never) as { id: string };
  const planner = (action: string, more: object = {}) => app.runPlannerAction({ action, projectId, ...more } as never) as Promise<Shot>;
  await s.repository.saveAsset({ id: "ast_pier", ownerId: "local", kind: "image", source: "upload", storageKey: "assets/local/ast_pier/original.png", contentType: "image/png", bytes: 10, width: 640, height: 360, durationSec: null, posterKey: null, name: "The pier", createdAt: "2026-01-01T00:00:00.000Z" });
  const first = await planner("add-shot"); await planner("add-shot");
  await app.readEditorView(projectId);
  await planner("patch-shot", { shotId: first.id, patch: { startFrom: "image", cut: "hard", startImageAssetId: "ast_pier" } });
  await planner("add-shot", { atIndex: 0 });
  const copy = await planner("duplicate-shot", { shotId: first.id });
  await planner("move-shot", { shotId: copy.id, toIndex: 0 });
  // The Planner numbers a shot by its place, whatever it is saved as.
  const numbers = (await app.readPlanner("group_1", projectId)).shots.map((shot) => [shot.id, `Shot ${shot.index + 1}`]);
  expect(numbers.map(([id]) => id).slice(0, 3)).toEqual([copy.id, expect.any(String), first.id]);
  expect((await app.readEditorView(projectId)).shots.map((clip) => [clip.sourceShotId, clip.title])).toEqual(numbers);
  const uses = (await app.readAssetUses(["ast_pier"])).find((row) => row.id === projectId)!;
  expect(uses.shots.map((shot) => [shot.id, shot.title])).toEqual(numbers.filter(([id]) => id === copy.id || id === first.id));
});
