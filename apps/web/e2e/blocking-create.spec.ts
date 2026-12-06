import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "./test";
import { closeCreateInspector, createSection, pickSelectValue, shotDir, snap } from "./shot";

const dir = shotDir("blocking-create");
const ROLES = {
  planner: "replicate:deepseek-ai/deepseek-v3.1",
  image: "replicate:bytedance/seedream-4.5",
  imageEdit: "replicate:bytedance/seedream-4.5",
  videoPreview: "replicate:kwaivgi/kling-v4.0",
  videoFinal: "replicate:kwaivgi/kling-v3-omni-video",
  qaVision: "replicate:google/gemini-3-flash",
  describe: "replicate:google/gemini-3-flash",
  depth: "fal:fal-ai/depth-anything-video",
  segment: "fal:fal-ai/sam-3/video",
  stemSplit: "fal:fal-ai/demucs",
  upscale: "replicate:topazlabs/video-upscale",
};

async function seed(page: Page) {
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14, replicateKey: "fake-token", falKey: "fake-token", modelRoles: ROLES } });
}
async function start(page: Page, prompt = "A courier crosses the street at dusk.") {
  await page.goto("/generate");
  await page.getByRole("textbox", { name: /^prompt$/i }).fill(prompt);
}
async function noOverflow(page: Page) {
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(wide, "the page scrolls sideways").toBeLessThanOrEqual(1);
}

/** Turns on Block the shot in the composer row. The model always drafts the layout. */
async function block(page: Page) {
  const on = page.locator("[data-blocking-switch=toggle]").getByRole("button", { name: /Block the shot$/ });
  if (await on.getAttribute("aria-pressed") !== "true") await on.click();
}
const stage = (page: Page) => page.locator("[data-layout-stage]");
/** A drafted layout to look at and edit: Let it rip with Show me the layout first stops at the layout. */
async function drafted(page: Page) {
  await block(page);
  await page.locator("[data-blocking-switch=choices]").getByRole("checkbox", { name: /show me the layout first/i }).check();
  await closeCreateInspector(page);
  const button = page.getByRole("button", { name: /^let it rip$/i });
  await expect(button).toBeEnabled({ timeout: 30_000 });
  await button.click();
  await expect(stage(page).locator("[data-blocking-summary]")).toBeVisible({ timeout: 60_000 });
}

test("Block the shot sits under the words; a drafted layout shows in the canvas, with a visible 3D view, and its settings in the inspector", async ({ page }, info) => {
  await seed(page);
  await start(page);
  await expect(page.locator("[data-blocking-switch=toggle]").getByRole("button", { name: /Block the shot$/ })).toHaveAttribute("aria-pressed", "false");
  await expect(stage(page)).toHaveCount(0);
  await drafted(page);
  await expect(stage(page).locator("[data-blocking-summary]")).toContainText(/4 s · 16:9 · 1 stand-in/);
  // The 3D view draws, or says plainly that it could not; the numbers always work.
  await expect(stage(page).locator("canvas, [data-state=error]").first()).toBeVisible({ timeout: 20_000 });
  // The 3D view keeps real room even with notes and tools below it.
  expect((await stage(page).locator(".layout-view").boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(180);
  // Playing moves the figures in the same 3D view: it is never rebuilt, so it never shows its loading line while playing.
  if (await stage(page).locator("canvas").count()) {
    await stage(page).locator("canvas").evaluate((node) => { (window as unknown as { riffCanvas?: Element }).riffCanvas = node; });
    await stage(page).getByRole("button", { name: "Play", exact: true }).click();
    await page.waitForTimeout(1200);
    await expect(stage(page).getByText("Loading the 3D view…")).toHaveCount(0);
    expect(await stage(page).locator("canvas").evaluate((node) => (window as unknown as { riffCanvas?: Element }).riffCanvas === node)).toBe(true);
    await expect(stage(page).locator("[data-blocking-time]")).not.toHaveText(/^0 s/);
  }
  await expect(page.locator("[data-blocking-switch=choices]").getByRole("button", { name: "I'll place it" })).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Canvas" }).getByRole("button", { name: "Layout", exact: true })).toHaveAttribute("aria-pressed", "true");
  await noOverflow(page);
  await snap(page, dir, info, "layout-canvas");
  const scene = await createSection(page, "Scene");
  await scene.getByRole("spinbutton", { name: "Length in seconds" }).fill("6");
  await expect(stage(page).locator("[data-blocking-summary]")).toContainText(/^6 s/);
  const standIns = await createSection(page, "Stand-ins");
  await standIns.getByRole("button", { name: /^add a stand-in$/i }).click();
  await expect(stage(page).locator("[data-blocking-summary]")).toContainText(/2 stand-ins/);
  await snap(page, dir, info, "layout-settings");
  await closeCreateInspector(page);
  await stage(page).getByRole("button", { name: "Undo", exact: true }).click();
  await expect(stage(page).locator("[data-blocking-summary]")).toContainText(/6 s · 16:9 · 1 stand-in/);
  await page.getByRole("group", { name: "Canvas" }).getByRole("button", { name: "Takes", exact: true }).click();
  await expect(stage(page)).toHaveCount(0);
});

test("a bad edit says why and never breaks the scene", async ({ page }) => {
  await seed(page);
  await start(page);
  await drafted(page);
  const scene = await createSection(page, "Scene");
  await scene.getByRole("spinbutton", { name: "Length in seconds" }).fill("99");
  await expect(stage(page).getByRole("alert")).toContainText(/length|duration/i);
  await expect(stage(page).locator("[data-blocking-summary]")).toContainText(/^4 s/);
});

test("the layout canvas and its settings pass the contrast check", async ({ page }) => {
  await seed(page);
  await start(page);
  await drafted(page);
  await createSection(page, "Stand-ins");
  await expect(stage(page)).toBeVisible();
  const results = await new AxeBuilder({ page }).include(".layout-canvas").include("[data-blocking-switch=toggle]").include(".kit-inspector").withRules(["color-contrast", "label", "button-name"]).analyze();
  expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([]);
});

test("Show me the layout first: Let it rip drafts the layout and stops there, with the drafting call in the price", async ({ page }) => {
  await seed(page);
  await start(page);
  await block(page);
  await page.locator("[data-blocking-switch=choices]").getByRole("checkbox", { name: /show me the layout first/i }).check();
  await expect(page.locator("[data-layout-empty]")).toContainText(/stops here/i);
  await closeCreateInspector(page);
  const button = page.getByRole("button", { name: /^let it rip$/i });
  await expect(button).toBeEnabled({ timeout: 30_000 });
  await button.click();
  await expect(stage(page).getByRole("group", { name: "Stand-ins" }).getByRole("button", { name: "Subject" })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("status").filter({ hasText: /look it over/i })).toBeVisible();
  const group = await page.evaluate(() => sessionStorage.getItem("riff.session"));
  const list = await page.request.get(`/api/jobs?groupId=${group}`).then((res) => res.json() as Promise<{ items: Array<{ kind: string }> }>);
  expect(list.items.filter((row) => row.kind === "video")).toHaveLength(0);
});

test("one Let it rip drafts the layout and makes a blocked take: routed to a layout model, layout frozen, clip drawn once", async ({ page }) => {
  test.setTimeout(180_000);
  await seed(page);
  await start(page);
  // Model drafts it, in one Let it rip: the layout is drafted, then the take is made with it.
  await block(page);
  await page.locator("[data-blocking-switch=choices]").getByRole("checkbox", { name: /show me the layout first/i }).uncheck();
  await closeCreateInspector(page);
  const button = page.getByRole("button", { name: /^let it rip$/i });
  await expect(button).toBeEnabled({ timeout: 30_000 });
  await button.click();
  // Both widths share one e2e data folder, so the second width can meet the same inputs as the first one's take. Ask for a new take.
  const fresh = page.getByRole("button", { name: /^let it rip · make a new take$/i });
  if (await fresh.waitFor({ state: "visible", timeout: 5_000 }).then(() => true, () => false)) await fresh.click();
  const group = await page.evaluate(() => sessionStorage.getItem("riff.session"));
  expect(group).toBeTruthy();
  let job: { status: string; payload: { model?: string; layout?: { sceneSpec: { subjects: unknown[] }; assetId: string | null }; cameraPresetId?: string | null; prompt?: string; routed?: { rule: number } } } | undefined;
  await expect.poll(async () => {
    // A dropped connection while the server is busy drawing is a retry, not a failure.
    const list = await page.request.get(`/api/jobs?groupId=${group}`).then((res) => res.json() as Promise<{ items: Array<typeof job & { kind: string }> }>, () => ({ items: [] }));
    job = list.items.find((row) => row?.kind === "video") ?? job;
    return job?.status;
  }, { timeout: 120_000, intervals: [1000] }).toBe("succeeded");
  expect(job!.payload.model).toContain("3d-to-video");
  expect(job!.payload.routed?.rule).toBe(8);
  expect(job!.payload.layout?.sceneSpec.subjects.length).toBeGreaterThan(0);
  expect(job!.payload.prompt).toMatch(/supplies only the camera, blocking, relative positions, timing and occlusion/);
  expect(job!.payload.cameraPresetId).toBeNull();
});

test("a layout and a motion clip are refused with a reason before spend", async ({ page }) => {
  await seed(page);
  const group = `group_blk_${Date.now()}`;
  const res = await page.request.post("/api/jobs", { data: { output: "video", groupId: group, prompt: "A courier", layout: {}, motionGuide: { clipAssetId: "ast_none", mode: "fast" } } });
  expect(res.ok()).toBe(false);
  expect(JSON.stringify(await res.json())).toMatch(/can't be combined|not found/i);
});

test("the layout step: Play is on screen, names are labelled, edits to the words flag a stale layout, and Redraft takes a note", async ({ page }) => {
  await seed(page);
  await start(page, "A courier crosses the street at dusk and waves to a driver. Wide shot, camera slowly pushes in.");
  await drafted(page);
  const play = stage(page).locator("[data-layout-play]");
  await expect(play).toBeInViewport();
  await expect(stage(page).locator("[data-layout-legend]")).toContainText("Subject");
  // The ready message sits in the layout view, never over the prompt.
  await expect(stage(page).locator("[data-layout-hint]")).toContainText(/look it over/i);
  const hint = await stage(page).locator("[data-layout-hint]").boundingBox();
  const prompt = await page.getByRole("textbox", { name: /^prompt$/i }).boundingBox();
  const overlaps = hint!.y < prompt!.y + prompt!.height && hint!.y + hint!.height > prompt!.y && hint!.x < prompt!.x + prompt!.width && hint!.x + hint!.width > prompt!.x;
  expect(overlaps, "the layout message covers the prompt").toBe(false);
  // Changing the words after drafting says the layout is out of date; keeping it clears the flag.
  await page.getByRole("textbox", { name: /^prompt$/i }).fill("A courier runs across the street at night.");
  await expect(stage(page).locator("[data-layout-stale]")).toBeVisible();
  await stage(page).getByRole("button", { name: "Keep this layout" }).click();
  await expect(stage(page).locator("[data-layout-stale]")).toHaveCount(0);
  // Redraft asks for a note and shows what it replaces before anything is spent.
  await page.locator("[data-layout-redraft-open]").click();
  await expect(page.getByRole("dialog").locator("[data-layout-redraft]")).toContainText(/replaces the current layout/i);
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await expect(page.locator("[data-layout-redraft]")).toHaveCount(0);
});

test("a staged shot from the recipe list rebuilds the layout, and Undo brings the old one back", async ({ page }, info) => {
  await seed(page);
  await start(page);
  await drafted(page);
  const scene = await createSection(page, "Scene");
  await pickSelectValue(page, /^staged shot$/i, "fight-coverage");
  // A fight is staged with two people; the one in the scene keeps its name.
  await expect(stage(page).locator("[data-blocking-summary]")).toContainText(/2 stand-ins/);
  await expect(scene.getByRole("textbox", { name: /what the shapes stand for/i })).toHaveValue(/exchange/i);
  await noOverflow(page);
  await snap(page, shotDir("blocking-create-2"), info, "staged-shot");
  await closeCreateInspector(page);
  await stage(page).getByRole("button", { name: "Undo", exact: true }).click();
  await expect(stage(page).locator("[data-blocking-summary]")).toContainText(/1 stand-in/);
});

test("the Stand-ins picker sets how people are drawn, and keeps it through a staged shot", async ({ page }, info) => {
  await seed(page);
  await start(page);
  await drafted(page);
  await createSection(page, "Scene");
  const picker = page.locator("#blocking-stand-ins");
  await expect(picker).toContainText(/auto: the model's choice/i);
  await pickSelectValue(page, /^stand-ins$/i, "pin");
  await expect(picker).toContainText(/pin: a plain shape/i);
  await expect(page.locator(".blocking-canvas")).toHaveAttribute("data-state", "ready", { timeout: 30_000 });
  await pickSelectValue(page, /^staged shot$/i, "two-shot-push");
  await expect(picker).toContainText(/pin: a plain shape/i);
  await noOverflow(page);
  await snap(page, shotDir("blocking-create-2"), info, "stand-ins-picker");
});
