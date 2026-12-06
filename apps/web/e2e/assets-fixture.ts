import { readFileSync } from "node:fs";
import { studioClipBytes } from "./create-fixture";
import { studioToneBytes } from "./editor-fixture";
import { expect, type Page } from "./test";

async function upload(page: Page, name: string, mimeType: string, buffer: Buffer) {
  const response = await page.request.post("/api/uploads", { timeout: 30_000, multipart: { file: { name, mimeType, buffer } } });
  expect(response.ok(), await response.text()).toBe(true);
  return ((await response.json()) as { assetId: string }).assetId;
}

export async function seedAssetReference(page: Page, name = "Window light", pack = "realistic") {
  const picture = await upload(page, `${name}.webp`, "image/webp", readFileSync(`apps/web/public/styles/${pack}.webp`));
  const response = await page.request.post("/api/library/references", { data: { name, kind: "location", notes: "A quiet room with soft side light.", assetIds: [picture] } });
  expect(response.ok(), await response.text()).toBe(true);
  return { id: ((await response.json()) as { id: string }).id, picture };
}

export async function seedAssetWorkspace(page: Page) {
  const [window, stage, cel, wash, sound, video] = await Promise.all([
    seedAssetReference(page), seedAssetReference(page, "Stage colours", "realistic-3d"), seedAssetReference(page, "Ink outlines", "cel"), seedAssetReference(page, "Colour wash", "watercolor"),
    upload(page, "Room tone.wav", "audio/wav", studioToneBytes()),
    upload(page, "Stage rehearsal.mp4", "video/mp4", studioClipBytes("apps/web/public/styles/realistic-3d.webp")),
  ]);
  const named = await page.request.put(`/api/library/generated/${video}`, { data: { name: "Stage rehearsal" } });
  expect(named.ok()).toBe(true);
  return { window, stage, cel, wash, sound, video };
}
