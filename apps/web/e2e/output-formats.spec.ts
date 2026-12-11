import { test, expect } from "./test";
import { createKind, createOutput, openEditorExport, pickSelectValue } from "./shot";
import { seedEditorMedia } from "./editor-fixture";

async function setup(page: import("./test").Page) {
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, replicateKey: "fake-token", falKey: "fake-token" } });
  await page.request.put("/api/settings", { data: { modelRoles: {
    planner: "replicate:openai/gpt-5.4", image: "replicate:bytedance/seedream-4.5", imageEdit: "replicate:bytedance/seedream-4.5",
    videoPreview: "fal:alibaba/wan-3.0/reference-to-video", videoFinal: "replicate:kwaivgi/kling-v3-omni-video", qaVision: "replicate:google/gemini-3-pro",
    describe: "replicate:google/gemini-3-pro", depth: "fal:fal-ai/depth-anything-video", segment: "fal:fal-ai/sam-3/video", stemSplit: "fal:fal-ai/demucs", upscale: "replicate:topazlabs/video-upscale",
  } } });
}

test("chosen native resolution is submitted and restored after reload", async ({ page }) => {
  await setup(page);
  await page.goto("/generate");
  await page.getByLabel(/^prompt$/i).fill("A dancer in a hallway");
  const output = await createOutput(page);
  await pickSelectValue(page, /native resolution/i, "720p");
  await output.getByRole("button", { name: "Done", exact: true }).click();
  const request = page.waitForRequest(r => r.url().endsWith("/api/jobs") && r.method() === "POST");
  await page.getByRole("button", { name: /^let it rip$/i }).click();
  const body = (await request).postDataJSON();
  expect(body.resolution).toBe("720p");
  await page.reload();
  await createOutput(page);
  await expect(page.getByRole("combobox", { name: /native resolution/i })).toContainText("720p");
});

test("a picture model's sizes are offered with its full HD size first chosen, and the size picked is sent and priced", async ({ page }) => {
  await setup(page);
  await page.goto("/generate");
  await createKind(page, "still");
  await page.getByLabel(/^prompt$/i).fill("A paper boat on a pond");
  const output = await createOutput(page);
  const size = output.getByRole("combobox", { name: /native resolution/i });
  await expect(size).toContainText("2K");
  const priced = page.waitForRequest(r => r.url().includes("/api/usage/estimate") && r.url().includes("resolution=4K"));
  await pickSelectValue(page, /native resolution/i, "4K");
  await priced;
  await output.getByRole("button", { name: "Done", exact: true }).click();
  const request = page.waitForRequest(r => r.url().endsWith("/api/jobs") && r.method() === "POST");
  await page.getByRole("button", { name: /^let it rip$/i }).click();
  expect((await request).postDataJSON().resolution).toBe("4K");
});

test("Home offers the picked model's sizes for a still, its full HD size first, and sends the one picked", async ({ page }) => {
  await setup(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Output options" }).click();
  const options = page.getByRole("dialog", { name: "Output options" });
  await options.getByRole("tab", { name: "Still" }).click();
  await expect(options.getByRole("combobox", { name: /^size$/i })).toContainText("2K");
  const priced = page.waitForRequest(r => r.url().includes("/api/usage/estimate") && r.url().includes("resolution=4K"));
  await pickSelectValue(page, /^size$/i, "4K");
  await priced;
  await options.getByRole("button", { name: "Close" }).click();
  await page.getByRole("textbox", { name: /describe what you want to make/i }).fill("A paper boat on a pond.");
  const request = page.waitForRequest(r => new URL(r.url()).pathname === "/api/jobs" && r.method() === "POST", { timeout: 20_000 });
  await page.getByRole("button", { name: "Let it rip" }).click();
  expect((await request).postDataJSON().resolution).toBe("4K");
});

/** The options a combobox lists, read by opening it. */
async function listed(page: import("./test").Page, box: import("@playwright/test").Locator) {
  await box.click();
  await expect(page.getByRole("option").first()).toBeVisible();
  const names = await page.getByRole("option").allInnerTexts();
  await page.keyboard.press("Escape");
  return names;
}

// Two clip models with different offerings, as their schemas list them: 720p to 4K in three shapes from 3 seconds, and 480p
// or 720p with the shape left to the model from 4 seconds. Every choice follows the model picked, and a size the new model
// lacks falls back to its default.
const FIRST_VIDEO = "replicate:kwaivgi/kling-v3-omni-video";
const SECOND_VIDEO = "fal:bytedance/seedance-2.0/fast/reference-to-video";
async function pickModel(page: import("./test").Page, within: import("@playwright/test").Locator) {
  await within.getByRole("combobox", { name: "Model", exact: true }).click();
  await page.locator(`[role="option"][data-value="${SECOND_VIDEO}"]`).click();
}

test("Create's choices follow the model picked: sizes, shapes and lengths change with it", async ({ page }) => {
  await setup(page);
  await page.request.put("/api/settings", { data: { modelRoles: { videoPreview: FIRST_VIDEO } } });
  await page.goto("/generate");
  const output = await createOutput(page);
  const size = output.getByRole("combobox", { name: /native resolution/i });
  expect(await listed(page, size)).toEqual(["720p", "1080p", "4k"]);
  await pickSelectValue(page, /native resolution/i, "4k");
  await expect(output.getByRole("radiogroup", { name: "Native aspect ratio" }).getByRole("radio")).toHaveText(["16:9", "9:16", "1:1"]);
  await pickModel(page, output);
  await expect(size).toContainText("480p");
  expect(await listed(page, size)).toEqual(["480p", "720p"]);
  await expect(output.getByText("Aspect ratio is set by the model or source.")).toBeVisible();
});

test("Home's choices follow the model picked: sizes, shapes and lengths change with it", async ({ page }) => {
  await setup(page);
  await page.request.put("/api/settings", { data: { modelRoles: { videoPreview: FIRST_VIDEO } } });
  await page.goto("/");
  await page.getByRole("button", { name: "Output options" }).click();
  const options = page.getByRole("dialog", { name: "Output options" });
  const size = options.getByRole("combobox", { name: /^size$/i });
  expect(await listed(page, size)).toEqual(["720p", "1080p", "4k"]);
  expect(await listed(page, options.getByRole("combobox", { name: /^aspect$/i }))).toEqual(["16:9 · Landscape", "9:16 · Portrait", "1:1 · Square"]);
  expect((await listed(page, options.getByRole("combobox", { name: /^length$/i })))[0]).toBe("3s");
  await pickSelectValue(page, /^size$/i, "4k");
  await pickModel(page, options);
  await expect(size).toContainText("480p");
  expect(await listed(page, size)).toEqual(["480p", "720p"]);
  expect((await listed(page, options.getByRole("combobox", { name: /^length$/i })))[0]).toBe("4s");
  await expect(options.getByRole("combobox", { name: /^aspect$/i })).toHaveCount(0);
});

test("Editor offers a delivery size that is not a generation setting", async ({ page }) => {
  await setup(page);
  await seedEditorMedia(page, false, 1);
  await page.goto("/editor");
  await expect(page.getByText("Delivery size", { exact: true })).toHaveCount(0);
  const output = await openEditorExport(page);
  await expect(output.getByText("Delivery size", { exact: true })).toBeVisible();
  await expect(output.getByRole("combobox", { name: /native resolution/i })).toHaveCount(0);
});

// A picture model whose size field names shapes ("square_hd") and also takes its own width and height: the shape picked is
// what it makes, its sizes are shown in plain words, and full HD is chosen first.
const SHAPED_STILL = "fal:alibaba/qwen-image-3/text-to-image";

test("Create sends the shape picked to a model that names sizes by shape, with plain size words and full HD first", async ({ page }) => {
  await setup(page);
  await page.request.put("/api/settings", { data: { modelRoles: { image: SHAPED_STILL } } });
  await page.goto("/generate");
  await createKind(page, "still");
  await page.getByLabel(/^prompt$/i).fill("A paper boat on a pond");
  const output = await createOutput(page);
  const size = output.getByRole("combobox", { name: /native resolution/i });
  await expect(size).toContainText("Full HD");
  expect(await listed(page, size)).toEqual(["HD", "Full HD", "2K"]);
  await output.getByRole("radiogroup", { name: "Native aspect ratio" }).getByRole("radio", { name: "9:16" }).click();
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/create-shaped-${test.info().project.name}.png` });
  await output.getByRole("button", { name: "Done", exact: true }).click();
  const request = page.waitForRequest(r => r.url().endsWith("/api/jobs") && r.method() === "POST");
  await page.getByRole("button", { name: /^let it rip$/i }).click();
  expect((await request).postDataJSON()).toMatchObject({ aspectRatio: "9:16", resolution: "1080p" });
});

test("Home sends the shape picked to a model that names sizes by shape, with plain size words and full HD first", async ({ page }) => {
  await setup(page);
  await page.request.put("/api/settings", { data: { modelRoles: { image: SHAPED_STILL } } });
  await page.goto("/");
  await page.getByRole("button", { name: "Output options" }).click();
  const options = page.getByRole("dialog", { name: "Output options" });
  await options.getByRole("tab", { name: "Still" }).click();
  const size = options.getByRole("combobox", { name: /^size$/i });
  await expect(size).toContainText("Full HD");
  expect(await listed(page, size)).toEqual(["HD", "Full HD", "2K"]);
  await pickSelectValue(page, /^aspect$/i, "9:16");
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/home-shaped-${test.info().project.name}.png` });
  await options.getByRole("button", { name: "Close" }).click();
  await page.getByRole("textbox", { name: /describe what you want to make/i }).fill("A paper boat on a pond.");
  const request = page.waitForRequest(r => new URL(r.url()).pathname === "/api/jobs" && r.method() === "POST", { timeout: 20_000 });
  await page.getByRole("button", { name: "Let it rip" }).click();
  expect((await request).postDataJSON()).toMatchObject({ aspectRatio: "9:16", resolution: "1080p" });
});
