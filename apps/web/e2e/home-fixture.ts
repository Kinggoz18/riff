import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import Database from "better-sqlite3";
import { seedEditorMedia } from "./editor-fixture";
import { expect, type Page } from "./test";

async function createProject(page: Page) {
  const response = await page.request.post("/api/planner", { data: { action: "create-project" } });
  expect(response.ok(), await response.text()).toBe(true);
  return ((await response.json()) as { id: string }).id;
}

export async function seedHomeProjects(page: Page) {
  const clip = await seedEditorMedia(page, false, 1);
  const empty = await createProject(page);
  const projectId = await createProject(page);
  const upload = await page.request.post("/api/uploads", { multipart: { file: {
    name: "Harbour.webp", mimeType: "image/webp", buffer: readFileSync("apps/web/public/styles/realistic.webp"),
  } } });
  expect(upload.ok(), await upload.text()).toBe(true);
  const { assetId } = await upload.json() as { assetId: string };
  const shot = await page.request.post("/api/planner", { data: { action: "add-shot", projectId } });
  expect(shot.ok(), await shot.text()).toBe(true);
  const { id: shotId } = await shot.json() as { id: string };
  const picture = await page.request.post("/api/planner", { data: { action: "patch-shot", projectId, shotId, patch: { cut: "hard", startFrom: "image", startImageAssetId: assetId } } });
  expect(picture.ok(), await picture.text()).toBe(true);

  const testRoot = process.env.RIFF_DATA_DIR;
  if (!testRoot || !basename(testRoot).startsWith("riff-e2e-run-")) throw new Error("The Home fixture requires an isolated fake database.");
  const db = new Database(join(testRoot, "riff.db"), { fileMustExist: true });
  try {
    const rename = db.prepare("UPDATE projects SET title = ? WHERE id = ?");
    rename.run("Harbour light", projectId);
    rename.run("Colour studies", clip);
    rename.run("Night signal", empty);
  } finally { db.close(); }
  return { projectId };
}
