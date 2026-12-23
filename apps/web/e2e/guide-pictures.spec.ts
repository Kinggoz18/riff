import { mkdirSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { seedAssetWorkspace } from "./assets-fixture";
import { seedCreateTakes } from "./create-fixture";
import { seedEditorMedia } from "./editor-fixture";
import { seedHomeProjects } from "./home-fixture";
import { seedPlannerPictures } from "./planner-fixture";
import { openInspector } from "./shot";
import { expect, test, type Page } from "./test";

/**
 * Retakes the pictures the Guide shows, from the app itself on the fake provider. It is skipped unless asked for:
 *
 *   RIFF_GUIDE_PICTURES=1 npx playwright test apps/web/e2e/guide-pictures.spec.ts --project=desktop
 *
 * Each picture is the screen at 1440 by 900, saved as WebP in apps/web/public/guide under the name guide.ts uses.
 */
const out = join(process.cwd(), "apps/web/public/guide");

test.describe.configure({ mode: "serial" });
test.skip(() => process.env.RIFF_GUIDE_PICTURES !== "1", "Set RIFF_GUIDE_PICTURES=1 to retake the Guide's pictures.");
test.beforeEach(({ page: _page }, info) => { test.skip(info.project.name !== "desktop", "The Guide's pictures are taken at desktop size."); });

async function ready(page: Page) {
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, replicateKey: "fake-token", falKey: "fake-token", retentionDays: 14 } });
}

async function save(page: Page, name: string) {
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator("main .skeleton")).toHaveCount(0);
  // Let pictures and posters finish, and any opening animation settle.
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(600);
  mkdirSync(out, { recursive: true });
  await sharp(await page.screenshot({ type: "png" })).webp({ quality: 84 }).toFile(join(out, `${name}.webp`));
}

test("Home", async ({ page }) => {
  // The background's one still frame, as reduced motion shows it, so the picture comes out the same each time.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await ready(page);
  await seedHomeProjects(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "What are we making?" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Recent projects" }).locator("li").first()).toBeVisible();
  const backdrop = page.locator(".home-backdrop");
  await expect(backdrop).toHaveAttribute("data-ready", "", { timeout: 15_000 });
  await expect(backdrop).toHaveCSS("opacity", "1");
  await save(page, "home");
});

test("Planner: Script, Board and Watch", async ({ page }) => {
  await seedPlannerPictures(page, "guide");
  await ready(page);
  await page.goto("/planner");
  await expect(page.getByRole("tab", { name: "Script" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("button", { name: /^Shot 1:/ }).first()).toBeVisible();
  await save(page, "planner-script");
  await page.goto("/planner?view=board");
  await page.getByRole("button", { name: /^Shot 1:/ }).first().click();
  await openInspector(page);
  await save(page, "planner-board");
  await page.goto("/planner?view=watch");
  await expect(page.getByRole("tab", { name: "Watch" })).toHaveAttribute("aria-selected", "true");
  await save(page, "planner-watch");
});

test("Editor", async ({ page }) => {
  await ready(page);
  await seedEditorMedia(page, true);
  await page.goto("/editor");
  await page.locator(".editor-v3.editor-ready").waitFor();
  await openInspector(page);
  await save(page, "editor");
});

test("Create, for a clip and for an image", async ({ page }) => {
  await ready(page);
  await seedCreateTakes(page, true);
  await page.goto("/generate");
  await expect(page.getByRole("button", { name: "Let it rip", exact: true })).toBeVisible();
  await openInspector(page);
  await save(page, "create");
  await page.goto("/generate?output=still");
  await expect(page.getByPlaceholder("Describe the image you want to create…")).toBeVisible();
  await save(page, "create-still");
});

test("Recast", async ({ page }) => {
  await ready(page);
  await page.goto("/recast");
  await expect(page.getByRole("button", { name: "Let it rip", exact: true })).toBeVisible();
  await openInspector(page);
  await save(page, "recast");
});

test("Assets and Cast", async ({ page }) => {
  await ready(page);
  await seedAssetWorkspace(page);
  await page.goto("/library");
  await expect(page.getByText("Stage rehearsal", { exact: true }).first()).toBeVisible();
  await save(page, "assets");
  await page.goto("/library/avatars");
  await page.getByRole("button", { name: /New cast/ }).first().click();
  await expect(page.getByRole("tablist", { name: "Avatar steps" })).toBeVisible();
  await save(page, "cast");
});

test("History", async ({ page }) => {
  test.setTimeout(180_000);
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, replicateKey: "fake-token", falKey: "fake-token", autoTagNewItems: false, modelRoles: { videoPreview: "replicate:kwaivgi/kling-v4.0", videoFinal: "replicate:kwaivgi/kling-v3-omni-video" } } });
  // A few takes with plain names, so the page shows a day of work.
  for (const prompt of ["A paper boat crosses a quiet pool at dawn.", "A guitarist walks into the light.", "The song ends and the room is still."]) {
    const started = await page.request.post("/api/jobs", { data: { prompt, groupId: `guide-${Date.now()}`, output: "video", durationSec: 4, aspectRatio: "16:9" } });
    expect(started.ok(), await started.text()).toBe(true);
    const { id } = await started.json() as { id: string };
    await expect.poll(async () => (await (await page.request.get(`/api/jobs/${id}`)).json()).status, { timeout: 60_000 }).toBe("succeeded");
  }
  await page.goto("/usage");
  await expect(page.getByRole("region", { name: "History canvas" }).getByText("Ready").first()).toBeVisible();
  await save(page, "history");
});

test("Settings: Keys, Storage, Models, Advanced and Extensions", async ({ page }) => {
  await ready(page);
  for (const [path, name, mark] of [["/settings/keys", "settings-keys", "Test key"], ["/settings/storage", "settings-storage", "Test connection"], ["/settings/models", "settings-models", "Refresh model list"], ["/settings/advanced", "settings-advanced", "Choose models for me"]] as const) {
    await page.goto(path);
    await expect(page.getByText(mark, { exact: true }).first()).toBeVisible();
    await save(page, name);
  }
  // A local-models provider, so the picture shows one beside the providers that ship with Riff. Nothing is called.
  const added = await page.request.post("/api/extensions/local", { data: { name: "My computer", address: "http://127.0.0.1:8080/v1", models: [{ id: "story-writer", does: "text" }, { id: "scene-reader", does: "vision" }, { id: "clip-maker", does: "video" }] } });
  expect(added.ok(), await added.text()).toBe(true);
  try {
    await page.goto("/settings/extensions");
    await expect(page.locator('[data-provider-extension="my-computer"]')).toBeVisible();
    await save(page, "settings-extensions");
  } finally {
    await page.request.delete("/api/extensions/providers", { data: { id: "my-computer" } });
  }
});
