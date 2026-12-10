import { expect, test } from "./test";
import { shotDir, snap } from "./shot";
import { studioClipBytes } from "./create-fixture";

// Someone arriving from one of the site's tool pages gets the first step of that job, and can leave it.
const dir = shotDir("start-card");

test.beforeEach(async ({ page }) => {
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, autoTagNewItems: false } });
  await page.request.post("/api/planner", { data: { action: "reset" } });
});

test("the background remover's start card takes a photo and opens Remove background on it", async ({ page }, info) => {
  test.setTimeout(120_000);
  await page.goto("/editor?start=image-background-remover");
  const card = page.getByRole("dialog", { name: "Remove a background", exact: true });
  await expect(card).toBeVisible();
  await expect(card.locator("[data-start-card]")).toContainText("Upload a photo");
  await snap(page, dir, info, "remove-background-card");
  const { default: sharp } = await import("sharp");
  const photo = await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="100%" height="100%" fill="#f2f2f2"/><circle cx="200" cy="150" r="80" fill="#c01030"/></svg>')).png().toBuffer();
  const chooser = page.waitForEvent("filechooser");
  await card.getByRole("button", { name: "Upload a photo", exact: true }).click();
  await (await chooser).setFiles({ name: "Product.png", mimeType: "image/png", buffer: photo });
  await expect(card).toBeHidden();
  // The photo goes on the timeline and Remove background opens on it.
  await expect(page.locator("[data-timeline-still]")).toHaveCount(1, { timeout: 30_000 });
  const remover = page.getByRole("dialog", { name: "Remove background", exact: true });
  await expect(remover).toBeVisible({ timeout: 15_000 });
  // It waits for you: the next step is named, and the cutout starts on the button.
  await expect(remover.locator("[data-cutout-next]")).toContainText("Press Remove background");
  await remover.getByRole("button", { name: "Remove background", exact: true }).click();
  await expect(remover.getByRole("img", { name: "Background removed", exact: true })).toBeVisible({ timeout: 20_000 });
  await snap(page, dir, info, "remove-background-ready");
  expect(new URL(page.url()).searchParams.get("start")).toBeNull();
});

test("the video background remover's start card takes a clip and opens Remove background on it, price first", async ({ page }, info) => {
  test.setTimeout(120_000);
  // The fake provider stands in for the matting model; its keys are fakes, so nothing is spent.
  await page.request.put("/api/settings", { data: { replicateKey: "fake-token", falKey: "fake-token", modelRoles: { image: "replicate:bytedance/seedream-4.5" } } });
  await page.goto("/editor?start=video-background-remover");
  const card = page.getByRole("dialog", { name: "Remove a video's background", exact: true });
  await expect(card).toBeVisible();
  await expect(card.locator("[data-start-card]")).toContainText("Remove background opens on it with its price");
  await snap(page, dir, info, "video-background-card");
  const chooser = page.waitForEvent("filechooser");
  await card.getByRole("button", { name: "Upload a clip", exact: true }).click();
  await (await chooser).setFiles({ name: "Dancer.mp4", mimeType: "video/mp4", buffer: studioClipBytes("apps/web/public/styles/realistic.webp") });
  await expect(card).toBeHidden();
  // The clip goes on the timeline and Remove background opens on it, waiting for Let it rip with its price shown.
  await expect(page.locator(".timeline-block")).toHaveCount(1, { timeout: 30_000 });
  const remover = page.getByRole("dialog", { name: "Remove background", exact: true });
  await expect(remover).toBeVisible({ timeout: 15_000 });
  await expect(remover.getByText("Dancer", { exact: true })).toBeVisible();
  await expect(remover.locator("[data-cutout-next]")).toContainText("Press Let it rip");
  await expect(remover.locator("[data-price-line]")).toContainText(/About|No price listed/, { timeout: 20_000 });
  await expect(remover.getByRole("button", { name: "Let it rip", exact: true })).toBeEnabled();
  await snap(page, dir, info, "video-background-ready");
  await remover.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(new URL(page.url()).searchParams.get("start")).toBeNull();
});

test("a start card can be left, does not come back on reload, and an unknown one shows nothing", async ({ page }) => {
  await page.goto("/editor?start=add-text-to-video");
  const card = page.getByRole("dialog", { name: "Add text to a video", exact: true });
  await expect(card).toBeVisible();
  await expect(card.getByRole("button", { name: "Upload a clip", exact: true })).toBeVisible();
  await card.getByRole("button", { name: "Not now", exact: true }).click();
  await expect(card).toBeHidden();
  expect(new URL(page.url()).searchParams.get("start")).toBeNull();
  await page.reload();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.goto("/editor?start=not-a-page");
  await expect(page.locator("[data-start-card]")).toHaveCount(0);
  // A job that starts with words opens on its screen with Start, which simply closes the card.
  await page.goto("/generate?start=ai-video-generator");
  const make = page.getByRole("dialog", { name: "Make a video", exact: true });
  await expect(make).toBeVisible();
  await make.getByRole("button", { name: "Start", exact: true }).click();
  await expect(make).toBeHidden();
});
