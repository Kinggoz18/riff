import { createSection } from "./shot";
import { expect, test, type Page } from "./test";
import { shotDir, snap } from "./shot";

const dir = shotDir("avatars");
const png = { name: "face.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=", "base64") };

const MEDIUM_ROLES = {
  planner: "replicate:openai/gpt-5.4",
  image: "replicate:bytedance/seedream-4.5",
  imageEdit: "replicate:bytedance/seedream-4.5",
  videoPreview: "fal:alibaba/wan-3.0/reference-to-video",
  videoFinal: "replicate:kwaivgi/kling-v3-omni-video",
  qaVision: "replicate:google/gemini-3-pro",
  describe: "replicate:google/gemini-3-pro",
  depth: "fal:fal-ai/depth-anything-video",
  segment: "fal:fal-ai/sam-3/video",
  stemSplit: "fal:fal-ai/demucs",
  upscale: "replicate:topazlabs/video-upscale",
};

async function onboard(page: Page) {
  await page.request.put("/api/settings", {
    data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 },
  });
}

async function seedKeys(page: Page) {
  await onboard(page);
  await page.request.put("/api/settings", {
    data: { replicateKey: "fake-token", falKey: "fake-token", modelRoles: MEDIUM_ROLES },
  });
}

async function clearAvatars(page: Page) {
  const listed = await page.request.get("/api/library/avatars");
  const data = (await listed.json()) as { items?: Array<{ id: string }> };
  for (const row of data.items ?? []) {
    await page.request.delete(`/api/library/avatars/${row.id}`);
  }
}

async function seedAvatar(page: Page) {
  const up = await page.request.post("/api/uploads", { multipart: { file: png } });
  const uploaded = (await up.json()) as { assetId?: string };
  expect(uploaded.assetId).toBeTruthy();
  const created = await page.request.post("/api/library/avatars", {
    data: { name: "Skipper", photoAssetId: uploaded.assetId, stylePackId: "cel", traits: { gender: "man" } },
  });
  expect(created.ok()).toBeTruthy();
}

test.beforeEach(async ({ page }) => {
  await onboard(page);
  await clearAvatars(page);
});

test("avatars empty state", async ({ page }, info) => {
  await page.goto("/library/avatars");
  await expect(page.getByRole("heading", { name: /^assets$/i })).toBeVisible();
  await expect(page.getByRole("tab", { name: /^cast$/i, selected: true }).or(page.getByRole("button", { name: "Asset type: Cast", exact: true }))).toBeVisible();
  await expect(page.getByText("No avatars yet.")).toBeVisible();
  await expect(page.getByText("Create one from a photo. A style is optional.")).toBeVisible();
  await expect(page.getByRole("button", { name: /^new cast member$/i })).toBeVisible();
  await expect(page.locator(".btn-primary")).toHaveCount(1);
  await expect(page.getByRole("complementary", { name: /^inspector$/i })).toHaveCount(0);
  await snap(page, dir, info, "avatars-empty");
});

test("create avatar enqueues a sheet job", async ({ page }, info) => {
  test.setTimeout(90_000);
  await seedKeys(page);
  await page.goto("/library/avatars");
  await page.getByRole("button", { name: /^new cast member$/i }).click();
  await page.getByLabel(/^name$/i).fill("Skipper");
  await page.locator('input[type="file"]').first().setInputFiles("apps/web/public/styles/realistic.webp");
  // The photo is there once its upload is done: the first one after the server starts can take longer than a page change.
  await expect(page.getByRole("button", { name: /^remove$/i })).toBeVisible({ timeout: 30_000 });
  await page.getByRole("tab", { name: /^style$/i }).click();
  await page.getByRole("button", { name: /^cel$/i }).click();
  await page.getByRole("tab", { name: /^body$/i }).click();
  await page.getByRole("button", { name: /^man$/i }).click();
  await page.getByRole("tab", { name: /^review$/i }).click();
  await expect(page.locator("[data-price-line]").first()).toBeVisible();
  await snap(page, dir, info, "avatar-review");
  const [res] = await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/library/avatars") && r.request().method() === "POST"),
    page.getByRole("button", { name: /^let it rip$/i }).click(),
  ]);
  expect(res.ok()).toBeTruthy();
  await expect(page.locator('.asset-grid .kit-card-select[aria-label="Skipper"]')).toBeVisible();
  await expect(page.getByText("Locked").first()).toBeVisible();
  await expect(page.getByText("One sheet.")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("button", { name: /^reshoot$/i })).toHaveCount(1, { timeout: 60_000 });
  await snap(page, dir, info, "avatars-created");
});

test("a photoreal sheet shows its likeness score, a cartoon sheet does not", async ({ page }) => {
  test.setTimeout(120_000);
  await seedKeys(page);
  for (const [pack, expectScore] of [["Realistic", true], ["Cel", false]] as const) {
    await clearAvatars(page);
    await page.goto("/library/avatars");
    await page.getByRole("button", { name: /^new cast member$/i }).click();
    await page.getByLabel(/^name$/i).fill("Skipper");
    await page.locator('input[type="file"]').first().setInputFiles(png);
    await page.getByRole("tab", { name: /^style$/i }).click();
    await page.getByRole("button", { name: new RegExp(`^${pack}$`, "i") }).click();
    await page.getByRole("tab", { name: /^body$/i }).click();
    await page.getByRole("button", { name: /^man$/i }).click();
    await page.getByRole("tab", { name: /^review$/i }).click();
    await expect(page.locator("[data-price-line]").first()).toBeVisible();
    await page.getByRole("button", { name: /^let it rip$/i }).click();
    await expect(page.getByRole("button", { name: /^reshoot$/i })).toHaveCount(1, { timeout: 60_000 });
    if (expectScore) await expect(page.locator("[data-likeness]")).toContainText("Likeness 88", { timeout: 30_000 });
    else await expect(page.locator("[data-likeness]")).toHaveCount(0);
  }
});

test("each paid avatar action shows estimate", async ({ page }) => {
  test.setTimeout(90_000);
  await seedKeys(page);
  await page.goto("/library/avatars");
  await page.getByRole("button", { name: /^new cast member$/i }).click();
  await page.getByLabel(/^name$/i).fill("Skipper");
  await page.locator('input[type="file"]').first().setInputFiles(png);
  await page.getByRole("tab", { name: /^style$/i }).click();
  await page.getByRole("button", { name: /^cel$/i }).click();
  await page.getByRole("tab", { name: /^body$/i }).click();
  await page.getByRole("button", { name: /^man$/i }).click();
  await page.getByRole("tab", { name: /^review$/i }).click();
  await expect(page.locator("[data-price-line]").first()).toBeVisible();
  await page.getByRole("button", { name: /^let it rip$/i }).click();
  await expect(page.getByRole("button", { name: /^reshoot$/i })).toHaveCount(1, { timeout: 60_000 });
  await expect(page.getByRole("complementary", { name: /^inspector$/i }).locator("[data-price-line]").first()).toBeVisible();
  await page.getByRole("button", { name: /^reshoot$/i }).click();
  const confirm = page.getByRole("dialog", { name: "Reshoot the sheet" });
  await expect(confirm.locator("[data-price-line]")).toContainText(/About \$|No price listed/);
  await expect(confirm.getByRole("button", { name: "Let it rip", exact: true })).toBeEnabled();
});

test("unlock asks before it changes the badge", async ({ page }) => {
  test.setTimeout(90_000);
  await seedKeys(page);
  await seedAvatar(page);
  await page.goto("/library/avatars");
  await page.getByRole("button", { name: /skipper/i }).click();
  await expect(page.getByText("Locked").first()).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /^unlock$/i }).click();
  await expect(page.getByRole("heading", { name: /unlock this avatar/i })).toBeVisible();
  await page.getByRole("dialog", { name: "Unlock this avatar?" }).getByRole("button", { name: /^unlock$/i }).click();
  await expect(page.getByRole("heading", { name: /unlock this avatar/i })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^lock$/i })).toBeVisible();
  await page.getByRole("button", { name: "Rename cast member", exact: true }).click();
  const rename = page.getByRole("dialog", { name: "Rename cast member", exact: true });
  await rename.getByLabel("Name", { exact: true }).fill("First mate");
  await rename.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("button", { name: "Actions for First mate", exact: true })).toBeVisible();
});

test("picker tab lists the avatar", async ({ page }) => {
  test.setTimeout(90_000);
  await seedKeys(page);
  await seedAvatar(page);
  await page.goto("/generate");
  await createSection(page, "Cast & references");
  await page.getByRole("button", { name: /^references$/i }).click();
  const dialog = page.getByRole("dialog", { name: /^references$/i });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("tab", { name: /^avatars$/i }).click();
  await expect(dialog.getByText("Skipper")).toBeVisible();
  await dialog.getByRole("button", { name: /skipper/i }).click();
  await expect(dialog.getByRole("button", { name: /^use 1$/i })).toBeEnabled();
});
