import AxeBuilder from "@axe-core/playwright";
import { seedCreateTakes } from "./create-fixture";
import { expect, test, type Page } from "./test";
import { createSection, createTakeMenu, closeCreateInspector, openInspector, shotDir, snap } from "./shot";

const dir = shotDir("create-inspector");
const ROLES = {
  planner: "replicate:deepseek-ai/deepseek-v3.1", image: "replicate:bytedance/seedream-4.5", imageEdit: "replicate:bytedance/seedream-4.5",
  videoPreview: "replicate:kwaivgi/kling-v4.0", videoFinal: "replicate:kwaivgi/kling-v3-omni-video", qaVision: "replicate:google/gemini-3-flash",
  describe: "replicate:google/gemini-3-flash", depth: "fal:fal-ai/depth-anything-video", segment: "fal:fal-ai/sam-3/video", stemSplit: "fal:fal-ai/demucs", upscale: "replicate:topazlabs/video-upscale",
};

async function seed(page: Page) {
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14, replicateKey: "fake-token", falKey: "fake-token", modelRoles: ROLES } });
}

test("Create uses the shared regions and removes the old rail and duplicated output controls", async ({ page }, info) => {
  await seed(page);
  await page.goto("/generate");
  await expect(page.locator(".kit-canvas-header")).toHaveCount(1);
  // Panes start closed on every screen; a person's own toggle opens them (a sheet on a narrow screen).
  const narrow = info.project.name === "mobile";
  await expect(page.locator(".kit-inspector")).toBeHidden();
  await expect(page.getByText("Describe a shot below. Your takes appear here.", { exact: true })).toBeVisible();
  await snap(page, dir, info, "empty", false);
  await expect(page.locator(".create-composer-models, .workspace-next, [data-generate-step], .step-rail, .create-take-card")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Create", exact: true })).toHaveClass(/sr-only/);
  await expect(page.locator(".kit-main").getByRole("tab", { name: /^(Output|Look|Motion)$/ })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "History", exact: true })).toHaveCount(0);
  await openInspector(page);
  const pane = page.locator(".kit-inspector");
  for (const name of ["Settings", "Sent", "Review"]) await expect(pane.getByRole("tab", { name, exact: true })).toBeVisible();
  for (const name of ["Shot", "Cast & references", "Frames", "Look", "Advanced"]) await expect(pane.locator("summary > .label", { hasText: new RegExp(`^${name}$`) })).toBeVisible();
  await expect(pane.locator("[data-output-controls]")).toHaveCount(0);
  await expect.poll(async () => Math.round((await pane.boundingBox())?.width ?? 0)).toBe(info.project.name === "mobile" ? 390 : 360);
  await snap(page, dir, info, "inspector");
  await page.goto("/generate?step=review");
  await expect(page).toHaveURL(/section=review/);
  // A link to Review points at the tab; it never opens a closed pane by itself.
  if (narrow) await page.getByRole("button", { name: "Inspector", exact: true }).click();
  await expect(page.locator(".kit-inspector").getByRole("tab", { name: "Review", exact: true })).toHaveAttribute("aria-selected", "true");
});

test("the summary chip edits all output settings in one place", async ({ page }) => {
  await seed(page);
  await page.goto("/generate");
  await page.getByRole("button", { name: /^Output settings/ }).click();
  const dialog = page.getByRole("dialog", { name: "Output settings", exact: true });
  await expect(dialog.locator("[data-output-controls]")).toBeVisible();
  await expect(dialog.getByRole("link", { name: "Change models in Settings", exact: true })).toBeVisible();
  await expect(dialog.getByRole("combobox", { name: "Quality", exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await expect(dialog).toBeHidden();
});

test("the take strip distinguishes loading from a failed read", async ({ page }, info) => {
  await seed(page);
  let release: () => void = () => undefined;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/jobs?*", async route => {
    await blocked;
    await route.fulfill({ status: 503, json: { message: "Takes unavailable" } });
  });
  await page.goto("/generate");
  try {
    await expect(page.getByText("Loading takes…", { exact: true })).toBeVisible();
    await snap(page, dir, info, "loading", false);
  } finally {
    release();
  }
  await expect(page.getByRole("region", { name: "Takes", exact: true }).getByRole("alert")).toHaveText("Takes could not be loaded. Reload the page.");
  await snap(page, dir, info, "error", false);
});

test("image tasks that need a model we cannot run yet are listed as Soon", async ({ page }) => {
  await seed(page);
  await page.goto("/generate?output=still&section=look");
  await createSection(page, "Shot");
  await expect(page.locator("[data-soon-tasks]")).toContainText(/Outpaint.*Relight.*Split into layers/);
});

test("takes show a status dot and what changed, and can be started from, repeated and compared", async ({ page }, info) => {
  test.setTimeout(180_000);
  await seed(page);
  await page.goto("/generate");
  const box = page.getByLabel(/^prompt$/i);
  await box.fill(`a fox on a hill ${Date.now()}`);
  const rip = page.getByRole("button", { name: /^let it rip$/i });
  await rip.click();
  await expect(page.locator("[data-take-status='Ready']").first()).toBeVisible({ timeout: 90_000 });

  await expect(page.locator("[data-take]").first()).toHaveAttribute("title", /Ready · First take/);
  // Start from this take brings its words back.
  await box.fill("something else");
  await page.locator("[data-take]").first().getByLabel("Take actions", { exact: true }).click();
  await page.getByRole("menuitem", { name: /start from this take/i }).click();
  await expect(box).toHaveValue(/a fox on a hill/);
  // More like this makes a second take with a new seed, and the strip says what changed.
  const menu = await createTakeMenu(page);
  await menu.getByRole("button", { name: /more like this/i }).click();
  await expect(page.locator("[data-take]")).toHaveCount(1);
  await rip.click();
  await expect(page.locator("[data-take]")).toHaveCount(2, { timeout: 30_000 });
  await expect(page.locator("[data-take-status='Ready']")).toHaveCount(2, { timeout: 90_000 });
  await expect(page.locator("[data-take]").first()).toHaveAttribute("title", /Ready · .*seed/);
  await snap(page, dir, info, "takes");
  // Compare models opens a dialog with a price and a Let it rip.
  await closeCreateInspector(page);
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Compare takes", exact: true }).locator("video")).toHaveCount(2);
  await page.getByRole("dialog", { name: "Compare takes", exact: true }).getByRole("button", { name: "Close", exact: true }).click();
  await (await createTakeMenu(page)).getByRole("button", { name: /compare models/i }).click();
  const dialog = page.getByRole("dialog", { name: /compare models/i });
  await expect(dialog.locator("[data-price-line]").first()).toBeVisible();
  await expect(dialog.getByRole("button", { name: /let it rip/i })).toBeVisible();
  await dialog.getByRole("button", { name: /^cancel$/i }).click();
  await expect(dialog).toBeHidden();
});

test("populated Create keeps one focal point and exact shared region tokens", async ({ page }, info) => {
  await seed(page);
  await seedCreateTakes(page, true);
  await page.goto("/generate");
  await page.locator(".create-ready").waitFor();
  await page.getByLabel("Prompt", { exact: true }).fill("A musician waits in a sunlit room.");
  await expect(page.locator(".create-take-stage img")).toBeVisible();
  await expect(page.locator("[data-take]")).toHaveCount(6);
  await page.waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>(".create-take-stage img, .create-take-list img:not([loading=lazy])")].every(image => image.complete && image.naturalWidth > 0));
  await expect.poll(() => page.locator("[data-take=take_1] video").evaluate((video: HTMLVideoElement) => video.readyState)).toBeGreaterThanOrEqual(2);
  await page.getByLabel("Prompt", { exact: true }).blur();
  await expect(page.locator(".create-v3 .btn-primary")).toHaveCount(1);
  await snap(page, dir, info, "populated", false);
  const contrast = await new AxeBuilder({ page }).withRules(["color-contrast", "button-name", "label"]).analyze();
  expect(contrast.violations, JSON.stringify(contrast.violations, null, 2)).toEqual([]);
  await page.locator("[data-take=take_1] .kit-card-select").click();
  const player = page.locator(".create-take-stage video");
  await expect.poll(() => player.evaluate((video: HTMLVideoElement) => video.readyState)).toBeGreaterThanOrEqual(3);
  const media = await player.boundingBox();
  expect(media!.width / media!.height).toBeCloseTo(16 / 9, 1);
  await snap(page, dir, info, "clip", false);
  await page.locator("[data-take=take_0] .kit-card-select").click();
  const sizes = await page.evaluate(() => ({
    header: document.querySelector(".kit-canvas-header")?.getBoundingClientRect().height,
    composer: document.querySelector(".kit-dock-composer")?.getBoundingClientRect().height,
    takes: document.querySelector(".kit-dock-takes")?.getBoundingClientRect().height,
    canvas: getComputedStyle(document.querySelector(".kit-canvas")!).paddingLeft,
    overflow: document.documentElement.scrollWidth > innerWidth,
  }));
  expect(sizes.header).toBe(48); expect(sizes.composer).toBeLessThanOrEqual(300); expect(sizes.takes).toBe(88);
  expect(sizes.canvas).toBe(info.project.name === "mobile" ? "16px" : "32px"); expect(sizes.overflow).toBe(false);
  await createSection(page, "Shot");
  await expect.poll(async () => Math.round((await page.locator(".kit-inspector").boundingBox())?.width ?? 0)).toBe(info.project.name === "mobile" ? 390 : 360);
  await snap(page, dir, info, "populated-inspector", false);
  await closeCreateInspector(page);
  await page.getByRole("button", { name: /^Output settings/ }).click();
  await snap(page, dir, info, "output", false);
});

test("a cast mention uses the project picture and Look and a still can join the same cast", async ({ page }) => {
  test.setTimeout(90_000);
  await seed(page);
  const { readFileSync } = await import("node:fs");
  const { project } = await (await page.request.get("/api/planner")).json() as { project: { id: string } };
  const memoryUrl = `/api/projects/${project.id}/memory`;
  const { memory } = await (await page.request.get(memoryUrl)).json();
  const upload = await page.request.post("/api/uploads", {
    multipart: { file: { name: "mara.webp", mimeType: "image/webp", buffer: readFileSync("apps/web/public/styles/realistic.webp") } },
  });
  expect(upload.ok()).toBe(true);
  const { assetId } = await upload.json() as { assetId: string };
  const look = { stylePackId: null, lookPresetId: "natural-film", photoreal: false, notes: "Soft morning light." };
  const patch = await page.request.put(memoryUrl, { data: {
    revision: memory.revision, look, rules: [],
    cast: [{ id: "cast_mara", name: "Mara", kind: "person", pin: "named", references: [{ source: { type: "asset", id: assetId }, role: "identity", strength: 0.8 }] }],
  } });
  expect(patch.ok()).toBe(true);
  try {
    await page.addInitScript(id => sessionStorage.setItem("riff.project", id), project.id);
    await page.goto("/generate?output=still");
    const prompt = page.getByLabel("Prompt", { exact: true });
    await prompt.fill("@");
    await page.getByRole("group", { name: "Mention cast" }).getByRole("button", { name: "Mara", exact: true }).click();
    await expect(prompt).toHaveValue("@Mara ");
    await prompt.fill("@Mara waits at dawn.");
    await prompt.blur();
    await expect(page.locator(".create-prompt-mirror mark")).toHaveText("@Mara");
    const response = page.waitForResponse(result => result.url().endsWith("/api/jobs") && result.request().method() === "POST");
    await page.getByRole("button", { name: "Let it rip", exact: true }).click();
    const job = await (await response).json();
    expect(job.payload.references).toContainEqual(expect.objectContaining({ source: { type: "asset", id: assetId }, character: "Mara", role: "identity" }));
    expect(job.payload.compile.look).toEqual(look);
    expect(job.payload.projectId).toBe(project.id);
    await expect(page.locator(".create-take-stage img")).toBeVisible({ timeout: 60_000 });
    await (await createTakeMenu(page)).getByRole("button", { name: "Add to cast", exact: true }).click();
    await expect(page.getByText("Added to project cast.")).toBeVisible();
    const saved = await (await page.request.get(memoryUrl)).json();
    expect(saved.memory.cast).toHaveLength(2);
    expect(saved.memory.cast[1].references[0].source.type).toBe("asset");
  } finally {
    const latest = await (await page.request.get(memoryUrl)).json();
    await page.request.put(memoryUrl, { data: {
      revision: latest.memory.revision,
      cast: memory.cast,
      look: memory.look,
      rules: memory.rules,
    } });
  }
});

test("Quality decides which models the Model list offers", async ({ page }) => {
  await seed(page);
  await page.goto("/generate?output=still");
  await page.getByRole("button", { name: /^Output settings/ }).click();
  const dialog = page.getByRole("dialog", { name: "Output settings", exact: true });
  const models = async () => {
    await dialog.getByRole("combobox", { name: "Model", exact: true }).click();
    await expect(page.getByRole("option").first()).toBeVisible();
    const names = await page.getByRole("option").allInnerTexts();
    await page.keyboard.press("Escape");
    return names;
  };
  const quality = async (tier: string) => {
    await dialog.getByRole("combobox", { name: "Quality", exact: true }).click();
    await page.getByRole("option", { name: tier, exact: true }).click();
  };
  await quality("Low");
  const low = await models();
  expect(low.length).toBeGreaterThan(0);
  for (const name of low) expect(name).toMatch(/Qwen Image 3/);
  await quality("High");
  const high = await models();
  expect(high.some(name => /GPT Image 2/.test(name))).toBe(true);
  for (const name of high) expect(name).not.toMatch(/Qwen Image 3/);
  await expect(dialog.getByRole("combobox", { name: "Quality", exact: true })).toContainText("High");
});
