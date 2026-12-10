import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "./test";
import { plannerSetup, plannerState, seedPlan } from "./planner-fixture";
import { createTakeMenu, openShotSection, pickSelectValue, shotDir, shotMenu, snap } from "./shot";

const dir = shotDir("improve");
test.setTimeout(240_000);

const ROLES = {
  planner: "replicate:openai/gpt-5.4", image: "replicate:bytedance/seedream-4.5", imageEdit: "replicate:bytedance/seedream-4.5",
  videoPreview: "replicate:kwaivgi/kling-v4.0", videoFinal: "replicate:kwaivgi/kling-v3-omni-video", qaVision: "replicate:google/gemini-3-pro",
  describe: "replicate:google/gemini-3-pro", depth: "fal:fal-ai/depth-anything-video", segment: "fal:fal-ai/sam-3/video", stemSplit: "fal:fal-ai/demucs", upscale: "replicate:topazlabs/video-upscale",
};

async function drag(page: Page, area: ReturnType<Page["locator"]>) {
  const box = (await area.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.25);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.6, { steps: 6 });
  await page.mouse.up();
}

const axe = (page: Page) => new AxeBuilder({ page }).include("dialog[open]").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();

test("a Create clip is improved in one marked area between two times, and comes back as a new take", async ({ page }, info) => {
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14, replicateKey: "fake-token", falKey: "fake-token", modelRoles: ROLES } });
  await page.goto("/generate");
  await page.getByLabel(/^prompt$/i).fill(`a fox on a hill ${Date.now()}`);
  await page.getByRole("button", { name: /^let it rip$/i }).click();
  await expect(page.locator("[data-take-status='Ready']").first()).toBeVisible({ timeout: 90_000 });
  const sent: Array<Record<string, unknown>> = [];
  page.on("request", r => { if (r.method() === "POST" && new URL(r.url()).pathname === "/api/improve-take") sent.push(r.postDataJSON()); });

  await (await createTakeMenu(page)).getByRole("button", { name: "Improve this take", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Improve this clip", exact: true });
  await expect(dialog).toBeVisible();
  // Describe is the default; Let it rip waits for words.
  await expect(dialog.getByRole("button", { name: "Describe a change" })).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.getByRole("button", { name: /^let it rip$/i })).toBeDisabled();
  await dialog.getByRole("button", { name: "Mark an area" }).click();
  await drag(page, dialog.locator(".improve-stage"));
  await expect(dialog.getByText(/^Area: \d+% wide, \d+% tall\.$/)).toBeVisible();
  // The test clip is half a second long: the span follows its real length, and a span of all of it is the whole clip.
  await expect(dialog.getByLabel("To (seconds)")).toHaveValue("0.5");
  await expect(dialog.getByText("Changes the whole clip.")).toBeVisible();
  await dialog.getByLabel("From (seconds)").fill("0.3");
  await expect(dialog.getByText("Choose at least half a second.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: /^let it rip$/i })).toBeDisabled();
  await dialog.getByLabel("From (seconds)").fill("0");
  await dialog.getByLabel("What should change").fill("the fox turns to look at the camera");
  await expect(dialog.locator("[data-price-line]").first()).toBeVisible();
  expect((await axe(page)).violations).toEqual([]);
  await snap(page, dir, info, "create-improve-clip");
  await dialog.getByRole("button", { name: /^let it rip$/i }).click();
  await expect(dialog).toBeHidden();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ change: "the fox turns to look at the camera", startSec: 0, endSec: 0.5 });
  expect((sent[0]!.region as { w: number }).w).toBeGreaterThan(0.2);
  // The improved clip is a new take, and an improved take offers no HD re-render of the old words.
  await expect(page.locator("[data-take]")).toHaveCount(2, { timeout: 30_000 });
  await expect(page.locator("[data-take-status='Ready']")).toHaveCount(2, { timeout: 120_000 });
  await snap(page, dir, info, "create-improved-take");
});

test("a Board shot's picture and prompt are improved from the shot menu and its Prompt section", async ({ page }, info) => {
  await plannerSetup(page);
  await seedPlan(page, "[plan] A paper boat crosses a rainy city.");
  await page.goto("/planner?view=board");
  // Pictures first: improving needs a picture to change.
  await page.locator(".plan-dock-primary").click();
  const ask = page.getByRole("dialog", { name: /make missing pictures|confirm generation/i });
  await ask.getByRole("button", { name: /^let it rip$/i }).click();
  await expect.poll(async () => (await plannerState(page)).shots.filter((shot: { startImageAssetId: string | null }) => shot.startImageAssetId).length, { timeout: 120_000 }).toBeGreaterThan(0);
  const first = (await plannerState(page)).shots[0] as { id: string; startImageAssetId: string | null };
  expect(first.startImageAssetId).toBeTruthy();
  await page.reload();

  const menu = await shotMenu(page, 1);
  await expect(menu.getByRole("menuitem", { name: "Improve prompt", exact: true })).toBeEnabled();
  await expect(menu.getByRole("menuitem", { name: /^Improve clip/ })).toBeDisabled();
  await menu.getByRole("menuitem", { name: "Improve picture", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Improve this picture", exact: true });
  await expect(dialog.locator("img")).toBeVisible();
  // No clip yet: nothing to say about one.
  await expect(dialog.locator("[data-improve-clip-made]")).toHaveCount(0);
  await dialog.getByLabel("What should change").fill("make the boat bright yellow");
  // The picture edit model's sizes, its full HD size chosen first; the one picked is sent.
  await expect(dialog.getByRole("combobox", { name: /^size$/i })).toContainText("2K");
  await pickSelectValue(page, /^size$/i, "4K");
  expect((await axe(page)).violations).toEqual([]);
  await snap(page, dir, info, "board-improve-picture");
  const before = (await plannerState(page)).jobs.length;
  await dialog.getByRole("button", { name: /^let it rip$/i }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(async () => (await plannerState(page)).jobs.length).toBeGreaterThan(before);
  const job = (await plannerState(page)).jobs.find((row: { kind: string; payload: { editSource?: { assetId: string } } }) => row.kind === "image" && row.payload.editSource) as { payload: { shotId: string; references: unknown[]; editSource: { assetId: string }; prompt: string } };
  expect(job.payload.shotId).toBe(first.id);
  expect(job.payload.editSource.assetId).toBe(first.startImageAssetId);
  expect(job.payload.references).toEqual([]);
  expect((job.payload as { resolution?: string }).resolution).toBe("4K");
  expect(job.payload.prompt).toContain("Change this: make the boat bright yellow.");
  // When it is done, the improved picture replaces the one in use, and both stay as versions to step between.
  await expect.poll(async () => ((await plannerState(page)).shots[0] as { startImageAssetId: string }).startImageAssetId, { timeout: 120_000 }).not.toBe(first.startImageAssetId);
  const improved = ((await plannerState(page)).shots[0] as { startImageAssetId: string }).startImageAssetId;
  await openShotSection(page, "Frames");
  const versions = page.locator(".kit-inspector").getByRole("region", { name: "Picture versions" });
  await expect(versions.locator("[data-version]")).toHaveCount(2);
  await expect(versions.getByText("Version 2 · improved in use")).toBeVisible();
  await expect(versions.getByText("make the boat bright yellow")).toBeVisible();
  await versions.scrollIntoViewIfNeeded();
  await snap(page, dir, info, "board-picture-versions");
  await versions.getByRole("button", { name: "Previous", exact: true }).click();
  await expect.poll(async () => ((await plannerState(page)).shots[0] as { startImageAssetId: string }).startImageAssetId).toBe(first.startImageAssetId);
  await expect(versions.getByText("Version 1 in use")).toBeVisible();
  await versions.getByRole("button", { name: "Use Version 2 · improved" }).click();
  await expect.poll(async () => ((await plannerState(page)).shots[0] as { startImageAssetId: string }).startImageAssetId).toBe(improved);

  // Prompt Improve sits under the shot's words.
  await openShotSection(page, "Prompt");
  const improve = page.locator(".kit-inspector").getByRole("button", { name: "Improve", exact: true });
  await improve.click();
  const promptDialog = page.getByRole("dialog", { name: "Improve prompt", exact: true });
  await expect(promptDialog.getByText(/keeping the people, product and place it shows/)).toBeVisible();
  await snap(page, dir, info, "board-improve-prompt");
  await promptDialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(promptDialog).toBeHidden();
});
