import { seedEditorMedia } from "./editor-fixture";
import { expect, test, type Page } from "./test";
import { closeEditorControls, editorClipMenu, shotDir, snap } from "./shot";

const dir = shotDir("editor-generative");
const ROLES = {
  planner: "replicate:deepseek-ai/deepseek-v3.1", image: "replicate:bytedance/seedream-4.5", imageEdit: "replicate:bytedance/seedream-4.5",
  videoPreview: "fal:alibaba/wan-3.0/reference-to-video", videoFinal: "replicate:kwaivgi/kling-v3-omni-video", qaVision: "replicate:google/gemini-3-flash",
  describe: "replicate:google/gemini-3-flash", depth: "fal:fal-ai/depth-anything-video", segment: "fal:fal-ai/sam-3/video", stemSplit: "fal:fal-ai/demucs", upscale: "replicate:topazlabs/video-upscale",
};

async function seedShots(page: Page) {
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14, replicateKey: "fake-token", falKey: "fake-token", modelRoles: ROLES, budget: { perJobCalls: 8, perProjectCalls: 80, perJobRetries: 3, perProjectRetries: 24 } } });
  await seedEditorMedia(page, false, 2);
}

test("the timeline toolbar is icons with names, shortcuts and tooltips, with + Track and a generative menu", async ({ page }, info) => {
  test.setTimeout(150_000);
  await seedShots(page);
  await page.goto("/editor");
  const blocks = page.locator(".timeline-block");
  await expect(blocks).toHaveCount(2, { timeout: 60_000 });
  const bar = page.getByRole("toolbar", { name: "Timeline tools" });
  for (const [name, key] of [["Select", "V"], ["Razor", "C"], ["Trim", "T"], ["Generative edits", "G"]] as const) {
    const button = bar.getByRole("button", { name, exact: true });
    await expect(button).toHaveAttribute("aria-keyshortcuts", key);
    await expect(button).toHaveAttribute("title", new RegExp(`\\(${key}\\)`));
  }
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toHaveAttribute("title", /⌘Z/);
  await expect(page.getByRole("button", { name: "+ Track", exact: true })).toBeVisible();
  const clipMenu = await editorClipMenu(page);
  for (const [name, key] of [["Split at playhead", "S"], ["Duplicate clip", "D"], ["Remove from timeline", "Delete"]] as const) {
    await expect(clipMenu.getByRole("menuitem", { name, exact: true })).toHaveAttribute("aria-keyshortcuts", key);
  }
  await page.keyboard.press("Escape");
  await expect(clipMenu).toBeHidden();
  await expect(blocks.first()).toHaveText("Stage");
  // Keyboard: D duplicates the selected clip, then Undo restores.
  await page.locator(".editor-monitor").focus();
  await page.keyboard.press("d");
  await expect(blocks).toHaveCount(3, { timeout: 15_000 });
  await page.keyboard.press("ControlOrMeta+z");
  await expect(blocks).toHaveCount(2, { timeout: 15_000 });
  await snap(page, dir, info, "toolbar");
  await page.keyboard.press("g");
  await expect(page.getByRole("dialog", { name: "Generative edits" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Generative edits" })).toHaveCount(0);
});

test("Extend and Voiceover each ask with a price, then add a clip or a sound to the timeline", async ({ page }, info) => {
  test.setTimeout(180_000);
  await seedShots(page);
  await page.goto("/editor");
  const blocks = page.locator(".timeline-block");
  await expect(blocks).toHaveCount(2, { timeout: 60_000 });
  await page.getByRole("toolbar", { name: "Timeline tools" }).getByRole("button", { name: "Generative edits", exact: true }).click();
  const menu = page.getByRole("dialog", { name: "Generative edits" });
  await menu.getByRole("button", { name: /^Extend/ }).click();
  await expect(menu.locator("[data-price-line]").first()).toBeVisible();
  await snap(page, dir, info, "extend");
  await menu.getByRole("button", { name: /^let it rip$/i }).click();
  await expect(blocks).toHaveCount(3, { timeout: 90_000 });
  await expect(page.getByRole("dialog", { name: "Generative edits" })).toHaveCount(0);
  // Voiceover needs the voice line confirmed before it can run.
  await expect(blocks).toHaveCount(3);
  await blocks.first().click();
  await closeEditorControls(page);
  await page.getByRole("toolbar", { name: "Timeline tools" }).getByRole("button", { name: "Generative edits", exact: true }).click();
  await menu.getByRole("button", { name: /^Voiceover/ }).click();
  await menu.getByLabel("Words to say").fill("We leave at dawn.");
  const go = menu.getByRole("button", { name: /^let it rip$/i });
  await expect(go).toBeDisabled();
  await menu.getByRole("checkbox").check();
  await expect(go).toBeEnabled();
  await go.click();
  await expect(page.getByRole("list", { name: "Sound track" })).toBeVisible({ timeout: 90_000 });
});

test("Sound effects works on the part chosen, says what goes to the model, and lands the sound under that part", async ({ page }, info) => {
  test.setTimeout(180_000);
  await seedShots(page);
  await page.goto("/editor");
  const blocks = page.locator(".timeline-block");
  await expect(blocks).toHaveCount(2, { timeout: 60_000 });
  await blocks.first().click();
  await closeEditorControls(page);
  await page.getByRole("toolbar", { name: "Timeline tools" }).getByRole("button", { name: "Generative edits", exact: true }).click();
  const menu = page.getByRole("dialog", { name: "Generative edits" });
  await menu.getByRole("button", { name: /^Sound effects/ }).click();
  const note = menu.locator("[data-edit-part-note]");
  await expect(note).toHaveText("The whole clip goes to the model.");
  await menu.getByLabel("What it sounds like").fill("rain on a tin roof");
  await menu.getByLabel("From (s)").fill("0.5");
  await menu.getByLabel("To (s)").fill("1.5");
  await expect(note).toHaveText("Only 0.5–1.5 s goes to the model.");
  await snap(page, dir, info, "sound-part");
  // A part shorter than a second waits until it is longer; Whole clip brings the clip back.
  await menu.getByLabel("To (s)").fill("0.8");
  await expect(note).toHaveText("Choose at least 1 second.");
  const go = menu.getByRole("button", { name: /^let it rip$/i });
  await expect(go).toBeDisabled();
  await menu.getByLabel("To (s)").fill("1.5");
  await expect(go).toBeEnabled();
  const sent = page.waitForRequest(request => request.url().includes("/api/editor") && request.method() === "POST" && (request.postData() ?? "").includes("edit-start"));
  await go.click();
  const body = JSON.parse((await sent).postData() ?? "{}") as { edit?: { op?: string; startMs?: number; endMs?: number } };
  expect(body.edit).toMatchObject({ op: "sfx", startMs: 500, endMs: 1500 });
  await expect(page.getByRole("list", { name: "Sound track" })).toBeVisible({ timeout: 90_000 });
});
