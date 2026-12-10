import { expect, test, type Page } from "./test";
import { seedEditorMedia } from "./editor-fixture";
import { closeEditorControls, editorClipMenu, openEditorControls, shotDir, snap } from "./shot";

// A clip's Remove background is found where a photo's is: under its own tools in the inspector, and in its ⋯ menu.
const dir = shotDir("editor-cutout");

type EditorRead = { sequenceRevision: number; shots: Array<{ id: string; assetId: string | null; media?: string; effects?: { background?: string } }> };
const editorRead = async (page: Page) => (await (await page.request.get("/api/editor")).json()) as EditorRead;

test.beforeEach(async ({ page }) => {
  // The fake provider stands in for the matting model; its keys are fakes, so nothing is spent.
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, replicateKey: "fake-token", falKey: "fake-token", modelRoles: { image: "replicate:bytedance/seedream-4.5" } } });
});

test("Clip tools removes a clip's background after its price, lands it in the clip's place, and Undo brings the original back", async ({ page }, info) => {
  test.setTimeout(180_000);
  await seedEditorMedia(page, false, 1);
  await page.goto("/editor");
  await expect(page.getByRole("button", { name: /^export$/i })).toBeVisible({ timeout: 60_000 });
  const original = (await editorRead(page)).shots[0]!;
  expect(original.assetId).toBeTruthy();

  // The same tool sits in the clip's ⋯ menu.
  const menu = await editorClipMenu(page);
  await expect(menu.getByRole("menuitem", { name: "Remove background", exact: true })).toBeEnabled();
  await page.keyboard.press("Escape");

  await openEditorControls(page, "Clip");
  const tools = page.locator("[data-clip-tools]");
  await expect(tools).toBeVisible();
  await expect(tools).toContainText("Clip tools");
  await expect(tools).toContainText("Makes a transparent clip. Its price shows first, and Undo brings the original back.");
  await tools.scrollIntoViewIfNeeded();
  await snap(page, dir, info, "clip-tools", false);
  await tools.getByRole("button", { name: "Remove background", exact: true }).click();

  const dialog = page.getByRole("dialog", { name: "Remove background", exact: true });
  await expect(dialog).toBeVisible();
  // Nothing runs by itself: the price shows, and the model starts on Let it rip.
  await expect(dialog.getByRole("radiogroup", { name: "Method" })).toHaveCount(0);
  await expect(dialog.locator("[data-price-line]")).toContainText(/About|No price listed/, { timeout: 20_000 });
  await expect(dialog.getByText("It takes this clip’s place on the timeline, and Undo brings the original back.")).toBeVisible();
  await expect(dialog.locator("[data-cutout-next]")).toContainText("Press Let it rip");
  await snap(page, dir, info, "clip-cutout-price", false);
  await dialog.getByRole("button", { name: "Let it rip", exact: true }).click();
  await expect(dialog.locator("[data-cutout-working]").or(dialog.locator("[data-cutout-saved]"))).toBeVisible();
  // While it works, and once it is saved, the sheet says the cutout takes the clip's place.
  await expect(dialog.locator("[data-cutout-next]").or(dialog.locator("[data-cutout-saved]"))).toContainText("takes this clip’s place");
  // Closing the sheet keeps the work going; it still lands in the clip's place.
  await dialog.getByRole("button", { name: /^(Cancel|Done)$/ }).click();
  await expect(dialog).toBeHidden();

  let cutoutId = "";
  await expect.poll(async () => { cutoutId = (await editorRead(page)).shots[0]?.assetId ?? ""; return cutoutId && cutoutId !== original.assetId; }, { timeout: 120_000 }).toBe(true);
  const media = await page.request.get(`/api/media/${cutoutId}`);
  expect(media.headers()["content-type"]).toContain("video/webm");
  await expect(page.locator("[data-editor-note]")).toContainText("Background removed.", { timeout: 15_000 });
  await snap(page, dir, info, "clip-cutout-landed", false);

  // Undo brings the original clip back.
  await closeEditorControls(page);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(async () => (await editorRead(page)).shots[0]?.assetId, { timeout: 15_000 }).toBe(original.assetId);
});

test("a photo keeps its own picture tools, and Clip tools show only for a clip", async ({ page }) => {
  test.setTimeout(120_000);
  await seedEditorMedia(page, false, 1);
  await page.goto("/editor");
  await expect(page.getByRole("button", { name: /^export$/i })).toBeVisible({ timeout: 60_000 });
  // A photo has its own picture tools, never the clip's.
  const { default: sharp } = await import("sharp");
  const png = await sharp({ create: { width: 320, height: 180, channels: 3, background: "#2050d0" } }).png().toBuffer();
  await page.locator('input[aria-label="Import clips or photos"]').setInputFiles({ name: "Poster.png", mimeType: "image/png", buffer: png });
  await expect(page.locator("[data-timeline-still]")).toHaveCount(1, { timeout: 30_000 });
  await openEditorControls(page, "Photo");
  await expect(page.locator("[data-clip-tools]")).toHaveCount(0);
  await expect(page.locator("[data-still-tools]")).toBeVisible();
});
