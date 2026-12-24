import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { emptyMemory } from "@riff/core";
import { openLocal } from "../runtime.js";
import { clearLastPlan } from "./last-plan.js";
import { addPlannerShot } from "./shot-authoring.js";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

it("another idea leaves behind the shots, the words and the people the last plan made up, and keeps the person's own", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "riff-last-plan-")); dirs.push(dataDir);
  mkdirSync(join(dataDir, "files")); mkdirSync(join(dataDir, "tmp")); writeFileSync(join(dataDir, "secret.key"), randomBytes(32));
  const s = openLocal({ dataDir, start: false }), ownerId = "local", repository = s.repository;
  const shot = await addPlannerShot({ ownerId, repository, prompt: "Marcus slams a car door." });
  const person = (name: string, extra: object) => ({ id: `cast_${name.toLowerCase()}`, name, kind: "person", sourceId: null, references: [], sheetAssetId: null, viewAssetIds: [], description: "", pin: "named", identityAssets: [], ...extra });
  const before = (await repository.getProject(shot.projectId))!;
  const project = await repository.saveProject({ ...before, world: { ...before.world, logline: "A soap opera in a car park", memory: { ...emptyMemory(), cast: [person("Marcus", { by: "plan" }), person("Ada", { voice: "low and dry" })] } as never } });

  await clearLastPlan({ ownerId, project, short: "A presenter shows a flask in a home kitchen", repository });

  const after = (await repository.getProject(project.id))!;
  expect(after.world.memory!.cast.map((item) => [item.name, item.voice])).toEqual([["Ada", "low and dry"]]);
  expect(after.world.logline).toBe("");
  expect((await repository.listShots(project.id)).items).toEqual([]);
  s.db.close();
});
