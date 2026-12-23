import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { namedCast, parseWorld, type CastItem } from "@riff/core";
import { openLocal } from "../runtime.js";
import { addPlannerShot } from "./shot-authoring.js";
import { patchLibraryAvatar } from "./avatar-api.js";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
const NOW = "2026-01-01T00:00:00.000Z";

it("a renamed avatar is known by its new name in its projects, in their shots too, and nowhere else", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "riff-rename-")); dirs.push(dataDir);
  mkdirSync(join(dataDir, "files")); mkdirSync(join(dataDir, "tmp")); writeFileSync(join(dataDir, "secret.key"), randomBytes(32));
  const s = openLocal({ dataDir, start: false });
  for (const [id, ownerId] of [["avt_baby", "local"], ["avt_other", "local"], ["avt_theirs", "someone"]] as const) await s.repository.saveAvatar({ id, ownerId, name: "Baby", look: "A round baby", locked: false, views: [], createdAt: NOW, updatedAt: NOW });
  const shot = await addPlannerShot({ ownerId: "local", repository: s.repository, prompt: "Baby waves at another baby. Baby's hat falls off." });
  const member = (sourceId: string, name = "Baby"): CastItem => ({ id: `cast_${sourceId}`, name, kind: "person", sourceId, references: [{ source: { type: "avatar", id: sourceId }, role: "identity", strength: 1, character: name }], sheetAssetId: null, viewAssetIds: [], description: "", pin: "named", identityAssets: [] });
  const put = async (cast: CastItem[]) => { const project = (await s.repository.getProject(shot.projectId))!; const memory = parseWorld(project.world).memory!; await s.repository.saveProject({ ...project, world: { ...project.world, memory: { ...memory, cast } } }); };
  const read = async () => ({ memory: parseWorld((await s.repository.getProject(shot.projectId))!.world).memory!, prompt: (await s.repository.getShot(shot.id))!.prompt });
  const rename = (id: string, name: string) => patchLibraryAvatar({ ownerId: "local", id, body: { name }, repository: s.repository });

  await put([member("avt_baby")]);
  await rename("avt_other", "Zed");
  expect((await read()).memory.cast[0]!.name).toBe("Baby");
  const before = (await read()).memory.revision;
  await rename("avt_baby", "Pip");
  const after = await read();
  expect(after.memory.cast[0]).toMatchObject({ id: "cast_avt_baby", name: "Pip", references: [{ character: "Pip", source: { type: "avatar", id: "avt_baby" } }] });
  expect(after.memory.revision).toBe(before + 1);
  expect(after.prompt).toBe("Pip waves at another baby. Pip's hat falls off.");
  expect(namedCast(after.prompt, after.memory)).toEqual(["Pip"]);
  // A name that is a role in the film stays.
  await put([member("avt_baby", "The product")]);
  await rename("avt_baby", "Bottle");
  expect((await read()).memory.cast[0]!.name).toBe("The product");
  await expect(rename("avt_theirs", "Mine")).rejects.toThrow();
  s.db.close();
}, 30_000);
