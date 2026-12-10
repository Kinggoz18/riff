import { createSection, closeCreateInspector, closeInspector, createLook, createReview, confirmCreate, openShotSection, rip, openInspector } from "./shot";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "./test";
import { openEditorControls, shotDir, snap } from "./shot";

const dir = shotDir("input-readiness");
const png = { name: "start.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=", "base64") };

test.beforeEach(async ({ page }) => {
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, replicateKey: "fake-token", falKey: "fake-token", modelRoles: {
      planner: "replicate:openai/gpt-5.4", image: "replicate:bytedance/seedream-4.5", imageEdit: "replicate:bytedance/seedream-4.5",
      videoPreview: "fal:alibaba/wan-3.0/reference-to-video", videoFinal: "replicate:kwaivgi/kling-v3-omni-video", qaVision: "replicate:google/gemini-3-pro", describe: "replicate:google/gemini-3-pro",
      depth: "fal:fal-ai/depth-anything-video", segment: "fal:fal-ai/sam-3/video", stemSplit: "fal:fal-ai/demucs", upscale: "replicate:topazlabs/video-upscale",
    } } });
});

async function reference(page: Page) {
  const upload = await page.request.post("/api/uploads", { multipart: { file: png } });
  expect(upload.ok()).toBe(true);
  const { assetId } = await upload.json();
  const name = `Character ${Date.now()}`;
  const response = await page.request.post("/api/library/references", { data: { name, kind: "character", notes: "", assetIds: [assetId] } });
  expect(response.ok()).toBe(true);
  return { ...(await response.json()), name } as { id: string; name: string };
}

async function chooseReference(page: Page, name: string, trigger = "References") {
  await page.getByRole("button", { name: trigger, exact: true }).click();
  const picker = page.getByRole("dialog", { name: "References", exact: true });
  await picker.getByRole("button", { name: `${name} Character` }).click();
  await picker.getByRole("button", { name: "Use 1", exact: true }).click();
}

test("explicit input controls block buttons and shortcuts until their inputs exist", async ({ page }, info) => {
  const posts: string[] = [];
  page.on("request", request => { if (request.method() === "POST" && new URL(request.url()).pathname === "/api/jobs") posts.push(request.url()); });
  for (const query of ["output=still&use=edit", "mode=image"]) {
    await page.goto(`/generate?${query}`);
    await closeCreateInspector(page);
    await page.getByLabel("Prompt", { exact: true }).fill("A paper boat");
    await expect(page.getByRole("button", { name: "Let it rip", exact: true })).toBeDisabled();
    await page.keyboard.press("Control+Enter");
    expect(posts).toEqual([]);
  }
  await page.goto("/generate?mode=style&section=look");
  await closeCreateInspector(page);
  await page.getByLabel("Prompt", { exact: true }).fill("A paper boat");
  await createSection(page, "Cast & references"); await createSection(page, "Frames"); await createLook(page);
  const rip = page.getByRole("button", { name: "Let it rip", exact: true });
  await expect(rip).toBeEnabled();
  await page.getByRole("button", { name: "Cel", exact: true }).click();
  await expect(rip).toBeEnabled();
  await page.getByRole("button", { name: "Cel", exact: true }).click();
  await expect(rip).toBeEnabled();
  await snap(page, dir, info, "optional-style");
});

for (const output of ["still", "video"] as const) test(`${output} combines references and a pack while preserving input requirements`, async ({ page }, info) => {
  const ref = await reference(page);
  await page.goto(`/generate?output=${output}&mode=image`);
  await page.getByLabel("Prompt", { exact: true }).fill(`A boat ${Date.now()}`);
  await createSection(page, "Cast & references"); await createSection(page, "Frames"); await createLook(page);
  await page.getByRole("button", { name: "Cel", exact: true }).click();
  const rip = page.getByRole("button", { name: "Let it rip", exact: true });
  if (output === "video") await expect(rip).toBeDisabled();
  else await expect(rip).toBeEnabled();
  await chooseReference(page, ref.name);
  if (output === "video") {
    await expect(rip).toBeDisabled();
    await page.getByLabel("Start frame file", { exact: true }).setInputFiles(png);
  }
  await expect(rip).toBeEnabled();
  await page.reload();
  await createSection(page, "Frames");
  await createLook(page);
  // Uploaded start files cannot be restored by the browser; references and pack can.
  if (output === "video") {
    await expect(rip).toBeDisabled();
    await page.getByLabel("Start frame file", { exact: true }).setInputFiles(png);
  }
  await expect(page.getByRole("button", { name: "Cel", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(rip).toBeEnabled();
  expect(await page.locator(".kit-inspector").evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await snap(page, dir, info, `combined-${output}`);
  await closeCreateInspector(page);
  const response = page.waitForResponse(response => new URL(response.url()).pathname === "/api/jobs" && response.request().method() === "POST");
  await page.keyboard.press("Control+Enter");
  const submitted = await response;
  expect(submitted.ok(), await submitted.text()).toBe(true);
  const body = submitted.request().postDataJSON();
  expect(body).toMatchObject({ stylePresetId: "cel", mode: output === "video" ? "image" : "text", references: [{ source: { type: "reference", id: ref.id } }] });
  if (output === "video") expect(body.startImageAssetId).toBeTruthy();
});

test("avatar creation and Library saves require their fields before submission", async ({ page }, info) => {
  const posts: string[] = [];
  page.on("request", request => { if (request.method() === "POST" && /\/api\/library\/(avatars|references)$/.test(new URL(request.url()).pathname)) posts.push(request.url()); });
  await page.goto("/library/avatars?new=1");
  await page.evaluate(() => sessionStorage.removeItem("riff.avatar.form"));
  await page.reload();
  const create = page.getByRole("button", { name: "Let it rip", exact: true });
  const next = page.getByRole("button", { name: "Next: Style", exact: true });
  await expect(next).toBeDisabled();
  await page.getByLabel("Name", { exact: true }).fill("Skipper");
  await page.keyboard.press("Control+Enter");
  await expect(next).toBeDisabled();
  expect(posts).toEqual([]);
  await page.locator("form input[type=file]").setInputFiles(png);
  await expect(page.getByRole("button", { name: "Remove", exact: true })).toBeVisible();
  await expect(next).toBeEnabled();
  await expect(create).toHaveCount(0);
  await page.getByRole("tab", { name: "Style", exact: true }).click();
  await page.getByRole("button", { name: "Cel", exact: true }).click();
  await expect(create).toHaveCount(0);
  await page.getByRole("tab", { name: "Body", exact: true }).click();
  await page.getByRole("button", { name: "Man", exact: true }).click();
  await expect(create).toHaveCount(0);
  await page.getByRole("tab", { name: "Review", exact: true }).click();
  await expect(create).toBeEnabled();
  await page.request.put("/api/settings", { data: { replicateKey: "", falKey: "" } });
  await page.reload();
  await expect(create).toBeDisabled();
  await snap(page, dir, info, "avatar-required");
  await page.goto("/library?new=1");
  const save = page.getByRole("button", { name: "Save", exact: true });
  await expect(save).toBeDisabled();
  await page.getByLabel("Name", { exact: true }).fill("Skipper");
  await expect(save).toBeDisabled();
  await page.locator('input[type="file"]').setInputFiles(png);
  await expect(save).toBeEnabled();
  expect(posts).toEqual([]);
});

test("Recast requires a source and the references required by its mode", async ({ page }, info) => {
  const ref = await reference(page);
  const clip = join(mkdtempSync(join(tmpdir(), "riff-input-")), "source.mp4");
  const bin = ["node_modules/ffmpeg-static/ffmpeg", "packages/local/node_modules/ffmpeg-static/ffmpeg"].map(path => join(process.cwd(), path)).find(existsSync) ?? "ffmpeg";
  const result = spawnSync(bin, ["-y", "-f", "lavfi", "-i", "testsrc=duration=3.2:size=64x64:rate=24", "-pix_fmt", "yuv420p", clip], { encoding: "utf8" });
  expect(result.status, result.stderr).toBe(0);
  await page.goto("/recast");
  const rip = page.getByRole("button", { name: "Let it rip", exact: true });
  await expect(rip).toBeDisabled();
  await page.locator('input[type="file"][accept*="video/mp4"]').setInputFiles(clip);
  await expect(page.locator("video").first()).toBeVisible();
  await expect(rip).toBeDisabled();
  const posts: string[] = [];
  page.on("request", request => { if (request.method() === "POST" && new URL(request.url()).pathname === "/api/recast") posts.push(request.url()); });
  await page.keyboard.press("Control+Enter");
  expect(posts).toEqual([]);
  // The mode tabs are in the Inspector, which starts closed.
  await openInspector(page);
  await page.getByRole("tab", { name: "Restyle", exact: true }).click();
  await expect(rip).toBeDisabled();
  // On a phone the Inspector is a sheet over the page: it is closed to reach the cast.
  await closeInspector(page);
  await chooseReference(page, ref.name, "Add cast, products or outfits");
  await expect(rip).toBeEnabled();
  await snap(page, dir, info, "recast-ready");
});

test("Planner and Editor require shot prompts before rendering or reshooting", async ({ page }) => {
  test.setTimeout(90_000);
  await page.request.post("/api/planner", { data: { action: "reset" } });
  await page.goto("/planner");
  await page.getByLabel("Brief or script", { exact: true }).fill("[plan] A paper boat crosses a rainy city.");
  await rip(page);
  await expect(page.getByText(/^2 shots · \d/).first()).toBeVisible({ timeout: 60_000 });
  await page.getByRole("tab", { name: "Board", exact: true }).click();
  await page.getByRole("button", { name: "Plan tools", exact: true }).click();
  await page.getByRole("menuitem", { name: "Save or load a recipe", exact: true }).click();
  const recipes = page.getByRole("dialog", { name: "Recipes", exact: true });
  await expect(recipes.getByRole("button", { name: "Save recipe", exact: true })).toBeDisabled();
  await recipes.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("list", { name: "Shot board", exact: true }).getByRole("button", { name: /^Shot 1:/ }).click();
  await openShotSection(page, "Prompt");
  await page.getByLabel("Shot prompt", { exact: true }).fill(" ");
  await expect(page.getByRole("button", { name: /^Let it rip/ })).toBeDisabled();
  const renders: unknown[] = [];
  page.on("request", request => { if (request.method() === "POST" && new URL(request.url()).pathname === "/api/planner" && request.postDataJSON().action === "render") renders.push(request.postDataJSON()); });
  await page.keyboard.press("Control+Enter");
  expect(renders).toEqual([]);
  await page.goto("/editor");
  await openEditorControls(page, "Generation");
  const prompt = page.getByLabel("Prompt", { exact: true });
  await expect(prompt).toBeVisible();
  await prompt.fill(" ");
  await openEditorControls(page, "Review");
  await expect(page.getByRole("button", { name: "Reshoot", exact: true }).first()).toBeDisabled();
});

test("still reshoot uses saved inputs when the new starting point is incomplete", async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto("/generate?output=still");
  await page.getByLabel("Prompt", { exact: true }).fill(`A paper boat ${Date.now()}`);
  await page.getByRole("button", { name: "Let it rip", exact: true }).click();
  await expect(page.getByText("Ready", { exact: true }).first()).toBeVisible({ timeout: 45_000 });
  await page.getByLabel("Prompt", { exact: true }).fill("");
  await expect(page.getByRole("button", { name: "Let it rip", exact: true })).toBeDisabled();
  const response = page.waitForResponse(response => new URL(response.url()).pathname === "/api/jobs" && response.request().method() === "POST");
  await createReview(page);
  await page.getByRole("button", { name: "Reshoot", exact: true }).first().click();
  await confirmCreate(page);
  const reshoot = await response;
  expect(reshoot.ok(), await reshoot.text()).toBe(true);
  expect(reshoot.request().postDataJSON()).toMatchObject({ output: "still", mode: "text", stylePresetId: null, references: [] });
});

test("still steps and edit controls follow the attached inputs", async ({ page }, info) => {
  const ref = await reference(page);
  await page.goto("/generate?output=still&section=look");
  await createSection(page, "Shot");
  await expect(page.getByRole("tablist", { name: "Generate steps", exact: true })).toHaveCount(0);
  const useAs = page.getByRole("combobox", { name: "Image task", exact: true });
  await useAs.click();
  await expect(page.getByRole("option", { name: "Edit with references", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await createSection(page, "Cast & references");
  await chooseReference(page, ref.name);
  await useAs.click();
  await page.getByRole("option", { name: "Edit with references", exact: true }).click();
  const angles = page.getByRole("group", { name: "Angle", exact: true });
  await expect(angles).toBeVisible();
  await page.getByRole("button", { name: "Side", exact: true }).click();
  await expect(page).toHaveURL(/view=side/);
  await useAs.click();
  await page.getByRole("option", { name: "Single image", exact: true }).click();
  await expect(angles).toHaveCount(0);
  await expect(page).not.toHaveURL(/view=/);
  await snap(page, dir, info, "contextual-still");
  await closeCreateInspector(page);
  await page.getByLabel("Prompt", { exact: true }).fill("A paper boat at dusk");
  await expect(page.getByRole("button", { name: "Let it rip", exact: true })).toBeEnabled();
  const response = page.waitForResponse(response => new URL(response.url()).pathname === "/api/jobs" && response.request().method() === "POST");
  await page.keyboard.press("Control+Enter");
  const submitted = await response;
  expect(submitted.ok(), await submitted.text()).toBe(true);
  expect(submitted.request().postDataJSON()).toMatchObject({ useAs: "keyframe", viewAngleId: null });
});

test("an explicit view link waits for a subject reference before showing angles", async ({ page }, info) => {
  const ref = await reference(page);
  await page.goto("/generate?output=still&use=edit&section=look&view=front");
  const angles = page.getByRole("group", { name: "Angle", exact: true });
  await expect(angles).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Let it rip", exact: true })).toBeDisabled();
  await createSection(page, "Shot");
  await createSection(page, "Cast & references");
  await chooseReference(page, ref.name);
  await expect(angles).toBeVisible();
  await expect(page.getByRole("button", { name: "Front", exact: true })).toHaveAttribute("aria-pressed", "true");
  await snap(page, dir, info, "contextual-view");
  await page.getByRole("button", { name: `Remove ${ref.name}`, exact: true }).click();
  await expect(angles).toHaveCount(0);
  await expect(page).not.toHaveURL(/view=/);
  await expect(page.getByRole("button", { name: "Let it rip", exact: true })).toBeDisabled();
});
