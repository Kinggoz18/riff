import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseWorld, picksForTier, worldToJson } from "@riff/core";
import { openLocal } from "../runtime.js";
import { nodeSha256 } from "../hash.js";
import { resetWorkerForTests } from "../worker/loop.js";
import { clearHandlers } from "../worker/registry.js";
import { addPlannerShot } from "./shot-authoring.js";
import { enqueueMissingPictures } from "./shot-pictures.js";
import { runOver, stoppedRun } from "./stale-run.js";
import { stopPlannerWork } from "./stop-work.js";

const dirs: string[] = [];
afterEach(() => { resetWorkerForTests(); clearHandlers(); for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function folder() {
  const dataDir = mkdtempSync(join(tmpdir(), "riff-stop-")); dirs.push(dataDir);
  mkdirSync(join(dataDir, "files")); mkdirSync(join(dataDir, "tmp")); writeFileSync(join(dataDir, "secret.key"), randomBytes(32));
  return dataDir;
}

/** A film whose one shot shows a person with no picture yet, and its pictures asked for: hers is made first, then the shot's. */
async function asked(dataDir: string) {
  const s = openLocal({ dataDir, start: false });
  s.secrets.set("fal", Buffer.from("fake-token")); s.secrets.set("replicate", Buffer.from("fake-token"));
  s.settings.set("modelRoles", picksForTier("medium")); s.settings.set("autoTagNewItems", false); s.settings.set("onboarded", true);
  const shot = await addPlannerShot({ ownerId: "local", repository: s.repository, prompt: "Ines waits on the pier." });
  await s.repository.updateShot(shot.id, { spec: { subjects: [{ castId: "cast_ines", label: "Ines", action: "waits" }] } as never });
  const project = (await s.repository.getProject(shot.projectId))!;
  const memory = parseWorld(project.world).memory!;
  await s.repository.saveProject({ ...project, world: { ...project.world, memory: { ...memory, cast: [{ id: "cast_ines", name: "Ines", kind: "person", description: "woman, 30s, orange raincoat", references: [], pin: "named" }] } } as never });
  await enqueueMissingPictures({ ownerId: "local", projectId: shot.projectId, groupId: "stop", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, hash: nodeSha256 });
  return { s, projectId: shot.projectId };
}

describe("Stop", () => {
  it("cancels what is waiting in this film only, and holds for work asked for before it, not after", async () => {
    const { s, projectId } = await asked(folder());
    const other = await s.jobQueue.enqueue({ ownerId: "local", kind: "image", payload: { prompt: "a mug", projectId: "prj_other" } as never });
    const early = (await s.jobQueue.list({ ownerId: "local", kind: ["image"] }, { limit: 20 })).items.find((job) => job.id !== other.id)!;
    await new Promise((done) => setTimeout(done, 5));
    expect(await stopPlannerWork({ ownerId: "local", projectId, queue: s.jobQueue, repository: s.repository })).toBe(1);
    expect([(await s.jobQueue.get(early.id))!.status, (await s.jobQueue.get(other.id))!.status]).toEqual(["cancelled", "queued"]);
    const later = { createdAt: new Date(Date.now() + 1000).toISOString(), payload: early.payload };
    expect([await stoppedRun(early, s.repository), await stoppedRun(later, s.repository), await stoppedRun(other, s.repository)]).toEqual([true, false, false]);
    // What a finished step does next asks the same: nothing after Stop, nothing after six hours, and otherwise the run goes on.
    const now = Date.now();
    expect(await runOver(early, now, s.repository)).toBe("Stop was pressed while this was being made, so the run ends with it.");
    expect(await runOver(later, now, s.repository)).toBeNull();
    expect(await runOver(other, now, s.repository)).toBeNull();
    expect(await runOver(other, now + 7 * 60 * 60 * 1000, s.repository)).toMatch(/six hours/);
    // The mark is part of the film, so a plan written over it keeps it.
    const world = (await s.repository.getProject(projectId))!.world;
    expect((worldToJson(parseWorld(world)) as { stoppedAt?: string }).stoppedAt).toBe(world.stoppedAt);
    s.db.close();
  });
});
