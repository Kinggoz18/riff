import { closeInspector, createSection, openInspector } from "./shot";
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ffmpeg from "ffmpeg-static";
import { expect, test, type Page } from "./test";
import { shotDir, snap } from "./shot";
const dir = shotDir("upload-ux");
const png = { name: "reference.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=", "base64") };
test.beforeEach(async ({ page }) => {
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, replicateKey: "fake-token", falKey: "fake-token", modelRoles: {
    image: "replicate:bytedance/seedream-4.5", imageEdit: "replicate:bytedance/seedream-4.5", videoPreview: "fal:alibaba/wan-3.0/reference-to-video", videoFinal: "replicate:kwaivgi/kling-v3-omni-video",
  } } });
});
async function holdUpload(page: Page, url = "**/api/uploads*") {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route(url, async route => { await gate; await route.continue(); });
  return release;
}
test("reference uploads show progress, select automatically, and support cancel or clearing", async ({ page }, info) => {
  await page.goto("/generate?output=still");
  await page.getByLabel("Prompt", { exact: true }).fill("A paper boat");
  await createSection(page, "Cast & references");
  const paid: string[] = [];
  page.on("request", request => { if (request.method() === "POST" && new URL(request.url()).pathname === "/api/jobs") paid.push(request.url()); });
  await page.getByRole("button", { name: "References", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "References", exact: true });
  await dialog.getByRole("tab", { name: "Uploads", exact: true }).click();
  await expect(dialog.getByText(/0 selected · 0 of/)).toBeVisible();
  const release = await holdUpload(page);
  const uploaded = page.waitForResponse(response => new URL(response.url()).pathname === "/api/uploads" && response.request().method() === "POST");
  await dialog.locator('input[type="file"]').setInputFiles(png);
  await expect(dialog.getByText(/Uploading 1 of 1/)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Use 0", exact: true })).toBeDisabled();
  await page.keyboard.press("Control+Enter");
  await page.keyboard.press("r");
  expect(paid).toEqual([]);
  await snap(page, dir, info, "reference-uploading");
  release();
  expect((await uploaded).ok()).toBe(true);
  await expect(dialog.getByRole("button", { name: "Use 1", exact: true })).toBeEnabled();
  await expect(dialog.getByRole("list", { name: "Selected references", exact: true }).getByText("reference.png", { exact: true })).toBeVisible();
  await snap(page, dir, info, "reference-selected");
  await dialog.getByRole("button", { name: "Use 1", exact: true }).click();
  await expect(page.getByRole("button", { name: "Remove Upload", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "References", exact: true }).click();
  await dialog.getByRole("button", { name: "Remove selected Upload", exact: true }).click();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByRole("button", { name: "Remove Upload", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "References", exact: true }).click();
  await dialog.getByRole("button", { name: "Remove selected Upload", exact: true }).click();
  await dialog.getByRole("button", { name: "Use 0", exact: true }).click();
  await expect(page.getByRole("button", { name: "Remove Upload", exact: true })).toHaveCount(0);
});
test("image tasks explain stills and frame links without offering unrelated frame roles", async ({ page }, info) => {
  await page.goto("/generate?output=still&section=look");
  await createSection(page, "Shot");
  const task = page.getByRole("combobox", { name: "Image task", exact: true });
  await expect(task).toContainText("Single image"); await task.click();
  await expect(page.getByRole("option", { name: /frame/i })).toHaveCount(0);
  await expect(page.getByRole("option", { name: "Edit with references", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await snap(page, dir, info, "image-task");
  await page.goto("/generate?output=still&use=first&section=look");
  await createSection(page, "Shot");
  await expect(task).toContainText("First frame for video");
  await expect(page.getByText(/This does not generate video/)).toBeVisible();
});
test("Library and Avatar photos show uploading and can be removed before saving", async ({ page }, info) => {
  for (const route of ["/library?new=1", "/library/avatars?new=1"]) {
    await page.goto(route);
    const release = await holdUpload(page);
    await page.locator('input[type="file"]').first().setInputFiles(png);
    await expect(page.getByText(/Uploading 1 of 1/)).toBeVisible();
    await expect(page.locator(".btn-primary")).toBeDisabled();
    release();
    const remove = page.getByRole("button", { name: "Remove", exact: true });
    await expect(remove).toHaveCount(1, { timeout: 20_000 }); await expect(remove).toBeEnabled();
    await snap(page, dir, info, route.includes("avatars") ? "avatar-photo" : "library-photo");
    await remove.click(); await expect(remove).toHaveCount(0);
    await page.unroute("**/api/uploads");
  }
});
test("single start frame has a preview and remove, and Recast source replacement is explicit", async ({ page }, info) => {
  test.setTimeout(60_000);
  await page.goto("/generate?mode=image&section=look");
  await createSection(page, "Frames");
  await page.getByLabel("Start frame file", { exact: true }).setInputFiles(png);
  await expect(page.getByAltText("Selected start frame")).toBeVisible();
  await expect(page.getByRole("button", { name: "Replace start frame", exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Preview Start frame", exact: true }).click();
  await page.getByRole("button", { name: "Close preview", exact: true }).click();
  await page.getByRole("button", { name: "Remove start frame", exact: true }).click();
  await expect(page.getByAltText("Selected start frame")).toHaveCount(0);
  const clip = join(mkdtempSync(join(tmpdir(), "riff-upload-")), "source.mp4");
  const made = spawnSync(ffmpeg!, ["-y", "-f", "lavfi", "-i", "testsrc=duration=1:size=64x64:rate=24", "-pix_fmt", "yuv420p", clip], { encoding: "utf8" });
  expect(made.status, made.stderr).toBe(0);
  await page.goto("/recast");
  const release = await holdUpload(page, "**/api/recast/source");
  await page.locator('input[type="file"][accept*="video/mp4"]').setInputFiles(clip);
  // The source's own place says so; the settings, closed here, name the file and can cancel it.
  await expect(page.getByRole("button", { name: /^Uploading source…/ })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Let it rip", exact: true })).toBeDisabled();
  release();
  await expect(page.getByRole("group", { name: "Source clip controls", exact: true })).toBeVisible({ timeout: 20_000 });
  // Its section folds to one line once there is a source.
  await openInspector(page); await page.locator(".kit-inspector summary").filter({ hasText: /^Source/ }).click();
  await expect(page.getByRole("button", { name: "Replace source", exact: true })).toBeVisible();
  await snap(page, dir, info, "recast-source");
  await page.getByRole("button", { name: "Remove source", exact: true }).click();
  await closeInspector(page);
  await expect(page.getByRole("button", { name: /Add a source clip/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Let it rip", exact: true })).toBeDisabled();
});


test("removing an applied upload survives a delayed metadata refresh", async ({ page }) => {
  await page.goto("/generate?output=still&section=look");
  await createSection(page, "Cast & references");
  await page.getByRole("button", { name: "References", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "References", exact: true });
  await dialog.getByRole("tab", { name: "Uploads", exact: true }).click();
  await dialog.locator('input[type="file"]').setInputFiles(png);
  await expect(dialog.getByRole("button", { name: "Use 1", exact: true })).toBeEnabled();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/library/references", async route => { await gate; await route.continue(); });
  const metadata = page.waitForResponse(response => new URL(response.url()).pathname === "/api/library/references" && response.request().method() === "GET");
  await dialog.getByRole("button", { name: "Use 1", exact: true }).click();
  await page.getByRole("button", { name: "Remove Upload", exact: true }).click();
  release(); await metadata;
  await expect(page.getByRole("button", { name: "Remove Upload", exact: true })).toHaveCount(0);
});
