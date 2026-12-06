import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { emptyMemory, emptyWorld, picksForTier } from "@riff/core";
import { openLocal } from "../runtime.js";
import { nodeSha256 } from "../hash.js";
import { carriedWorld, createEmptyPlannerProject, enqueuePlanJob, isPlaceholderTitle, setPlanOptions } from "./plan-api.js";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function setup() {
  const dataDir = mkdtempSync(join(tmpdir(), "riff-project-names-")); dirs.push(dataDir);
  mkdirSync(join(dataDir, "files")); mkdirSync(join(dataDir, "tmp")); writeFileSync(join(dataDir, "secret.key"), randomBytes(32));
  const s = openLocal({ dataDir, start: false });
  s.secrets.set("fal", Buffer.from("fake-token")); s.secrets.set("replicate", Buffer.from("fake-token"));
  s.settings.set("modelRoles", picksForTier("medium"));
  return s;
}

it("numbers new projects and lets the first plan name an untitled one", async () => {
  const s = setup();
  const first = await createEmptyPlannerProject({ ownerId: "local", repository: s.repository });
  const second = await createEmptyPlannerProject({ ownerId: "local", repository: s.repository });
  expect([first.title, second.title]).toEqual(["Untitled 1", "Untitled 2"]);
  await s.repository.saveProject({ ...first, title: "Rooftop chase" });
  const third = await createEmptyPlannerProject({ ownerId: "local", repository: s.repository });
  expect(third.title).toBe("Untitled 3");

  await enqueuePlanJob({ ownerId: "local", projectId: second.id, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, hash: nodeSha256, body: { short: "A boat crosses a rainy city at night.", groupId: "names" } });
  // A name is the brief's first sentence as a phrase: whole, with no full stop.
  expect((await s.repository.getProject(second.id))?.title).toBe("A boat crosses a rainy city at night");

  await enqueuePlanJob({ ownerId: "local", projectId: first.id, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, hash: nodeSha256, body: { short: "Something else entirely.", groupId: "names" } });
  expect((await s.repository.getProject(first.id))?.title).toBe("Rooftop chase");
});

it("a new project from a different brief keeps the world and starts the brief and shots fresh", () => {
  const world = { ...emptyWorld(), logline: "Old brief", story: "Old story", format: "ugc-ad", genre: "comedy", sound: { talking: "voice" as const, music: null, narratorVoiceId: "", captions: null, endCard: "" }, memory: { ...emptyMemory(), revision: 7, rules: [{ id: "r1", text: "Always golden hour.", pin: "always" as const }] }, shots: [{ prompt: "A shot" }] } as unknown as Parameters<typeof carriedWorld>[0];
  const carried = carriedWorld(world);
  expect(carried).toMatchObject({ logline: "", story: "", format: "ugc-ad", genre: "comedy", sound: world.sound, shots: [] });
  expect(carried.memory?.rules).toEqual(world.memory?.rules);
  expect(carried.memory?.revision).toBe(0);
  expect(carried.memory).not.toBe(world.memory);
});

it("keeps the format and genre on the project, and refuses ones that do not exist", async () => {
  const s = setup();
  const project = await createEmptyPlannerProject({ ownerId: "local", repository: s.repository });
  await setPlanOptions({ ownerId: "local", projectId: project.id, format: "ugc-ad", genre: null, repository: s.repository });
  expect((await s.repository.getProject(project.id))?.world).toMatchObject({ format: "ugc-ad" });
  await expect(setPlanOptions({ ownerId: "local", projectId: project.id, format: "nope", genre: null, repository: s.repository })).rejects.toThrow("That format is not available.");
});

it("treats only names nobody chose as placeholders", () => {
  expect(["Untitled 1", "Untitled 12", "Short", " Short "].map(isPlaceholderTitle)).toEqual([true, true, true, true]);
  expect(["Untitled", "Short film", "My Untitled 2", "Untitled 2b"].map(isPlaceholderTitle)).toEqual([false, false, false, false]);
});
