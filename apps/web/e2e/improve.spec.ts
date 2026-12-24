import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "./test";
import { plannerSetup, plannerState, seedPlan } from "./planner-fixture";
import { seedEditorMedia } from "./editor-fixture";
import { createOutput, createSection, createTakeMenu, openEditorControls, openShotSection, pickSelectValue, shotDir, shotMenu, snap } from "./shot";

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

/** The screen a job says it was started on. */
async function startedFrom(page: Page, jobId: string): Promise<unknown> {
  return ((await (await page.request.get(`/api/jobs/${jobId}`)).json()) as { payload?: { startedFrom?: unknown } }).payload?.startedFrom;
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
  const asked = page.waitForResponse(r => new URL(r.url()).pathname === "/api/improve-take" && r.request().method() === "POST");
  await dialog.getByRole("button", { name: /^let it rip$/i }).click();
  const improvedId = ((await (await asked).json()) as { id: string }).id;
  await expect(dialog).toBeHidden();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ change: "the fox turns to look at the camera", startSec: 0, endSec: 0.5 });
  expect((sent[0]!.region as { w: number }).w).toBeGreaterThan(0.2);
  // The improved clip is a new take, and an improved take offers no HD re-render of the old words.
  await expect(page.locator("[data-take]")).toHaveCount(2, { timeout: 30_000 });
  await expect(page.locator("[data-take-status='Ready']")).toHaveCount(2, { timeout: 120_000 });
  await snap(page, dir, info, "create-improved-take");
  // The job says which screen it was really started on, which is what a failed one's report names.
  expect(await startedFrom(page, improvedId)).toBe("create");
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
  expect(job.payload).toMatchObject({ startedFrom: "planner" });
  expect(job.payload.editSource.assetId).toBe(first.startImageAssetId);
  expect(job.payload.references).toEqual([]);
  expect((job.payload as { resolution?: string }).resolution).toBe("4K");
  // A shot's picture starts a clip of its film, so it keeps the film's shape.
  expect(job.payload).toMatchObject({ aspectRatio: (await plannerState(page)).project.aspectRatio });
  expect(job.payload).not.toHaveProperty("keepShape");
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

// A picture edit model whose size field takes a width and height: what it is sent shows the shape kept, exactly.
const SIZED_EDIT = "fal:openai/gpt-image-2/edit";

function fixtureDir(): string {
  const dir = process.env.RIFF_DATA_DIR;
  if (!dir || !basename(dir).startsWith("riff-e2e-run-")) throw new Error("A disposable browser fixture is required.");
  return dir;
}

/** What the fake provider was sent for a finished picture job. */
async function sentFor(page: Page, jobId: string): Promise<Record<string, unknown>> {
  let providerJobId = "";
  await expect.poll(async () => {
    const job = await (await page.request.get(`/api/jobs/${jobId}`)).json() as { status: string; result?: { providerJobId?: string } };
    providerJobId = job.result?.providerJobId ?? "";
    return job.status;
  }, { timeout: 90_000 }).toBe("succeeded");
  const stored = JSON.parse(readFileSync(join(fixtureDir(), "fake-jobs-fal.json"), "utf8")) as { jobs: Record<string, { request?: { input: Record<string, unknown> } }> };
  return stored.jobs[providerJobId]!.request!.input;
}

async function picture(width: number, height: number) {
  const { default: sharp } = await import("sharp");
  return sharp({ create: { width, height, channels: 3, background: "#2050d0" } }).png().toBuffer();
}

async function uploadPicture(page: Page, name: string, width: number, height: number) {
  const response = await page.request.post("/api/uploads", { multipart: { file: { name, mimeType: "image/png", buffer: await picture(width, height) } } });
  expect(response.ok(), await response.text()).toBe(true);
  return ((await response.json()) as { assetId: string }).assetId;
}

test("an uploaded picture is improved in its own shape from the Editor; a square and an odd shape too; a shape picked still wins", async ({ page }, info) => {
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14, replicateKey: "fake-token", falKey: "fake-token", modelRoles: { ...ROLES, imageEdit: SIZED_EDIT } } });
  await seedEditorMedia(page, false, 1);
  await page.goto("/editor");
  await expect(page.getByRole("button", { name: /^export$/i })).toBeVisible({ timeout: 60_000 });
  // A portrait photo, put on the timeline: nothing records a shape for it.
  await page.locator('input[aria-label="Import clips or photos"]').setInputFiles({ name: "Portrait.png", mimeType: "image/png", buffer: await picture(540, 960) });
  await expect(page.locator("[data-timeline-still]")).toHaveCount(1, { timeout: 30_000 });
  await openEditorControls(page, "Photo");
  await page.getByRole("button", { name: "Improve this picture", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Improve this picture", exact: true });
  await expect(dialog.getByText(/in the same shape\./)).toBeVisible();
  await dialog.getByLabel("What should change").fill("make the light warmer");
  await expect(dialog.getByRole("combobox", { name: /^size$/i })).toContainText("Full HD");
  await snap(page, dir, info, "editor-improve-portrait");
  const started = page.waitForResponse(r => new URL(r.url()).pathname === "/api/improve-take" && r.request().method() === "POST");
  await dialog.getByRole("button", { name: /^let it rip$/i }).click();
  const response = await started;
  expect(response.ok(), await response.text()).toBe(true);
  const portrait = (await response.json()) as { id: string };
  expect(response.request().postDataJSON()).not.toHaveProperty("aspectRatio");
  expect(((await (await page.request.get(`/api/jobs/${portrait.id}`)).json()) as { payload: unknown }).payload).toMatchObject({ aspectRatio: "9:16", keepShape: { width: 540, height: 960 } });
  // Full HD in the picture's shape, never the default 16:9.
  expect((await sentFor(page, portrait.id)).image_size).toEqual({ width: 1088, height: 1920 });

  // A square and an odd shape, improved the same way (as the Editor, Create and the Board send it).
  for (const [name, width, height, sent] of [["Square.png", 800, 800, { width: 1920, height: 1920 }], ["Odd.png", 1000, 625, { width: 1920, height: 1200 }]] as const) {
    const assetId = await uploadPicture(page, name, width, height);
    const res = await page.request.post("/api/improve-take", { data: { assetId, change: "make the light warmer", groupId: "group_shape" } });
    expect(res.ok(), await res.text()).toBe(true);
    expect((await sentFor(page, ((await res.json()) as { id: string }).id)).image_size, name).toEqual(sent);
  }
  // A shape picked wins over the picture's own, and the size picked is sent at that shape.
  const assetId = await uploadPicture(page, "Picked.png", 540, 960);
  const picked = await page.request.post("/api/improve-take", { data: { assetId, change: "make the light warmer", groupId: "group_shape", aspectRatio: "16:9", resolution: "1440p" } });
  expect(picked.ok(), await picked.text()).toBe(true);
  expect((await sentFor(page, ((await picked.json()) as { id: string }).id)).image_size).toEqual({ width: 2560, height: 1440 });
});

test("Create's picture edit keeps the attached picture's shape until another is picked", async ({ page }, info) => {
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14, replicateKey: "fake-token", falKey: "fake-token", modelRoles: { ...ROLES, imageEdit: SIZED_EDIT } } });
  const assetId = await uploadPicture(page, "Portrait.png", 540, 960);
  const name = `Portrait ${Date.now()}`;
  const made = await page.request.post("/api/library/references", { data: { name, kind: "character", notes: "", assetIds: [assetId] } });
  expect(made.ok(), await made.text()).toBe(true);
  await page.goto("/generate?output=still&use=edit");
  await page.getByLabel("Prompt", { exact: true }).fill("make the light warmer");
  await createSection(page, "Cast & references");
  await page.getByRole("button", { name: "References", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "References", exact: true });
  await picker.getByRole("button", { name: `${name} Character` }).click();
  await picker.getByRole("button", { name: "Use 1", exact: true }).click();
  // The picture's own shape is the shape, shown first, until another is picked.
  const output = await createOutput(page);
  const shapes = output.getByRole("radiogroup", { name: "Native aspect ratio" });
  await expect(shapes.getByRole("radio", { name: "Same shape as the picture" })).toHaveAttribute("aria-checked", "true");
  await snap(page, dir, info, "create-edit-picture-shape");
  await output.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByRole("button", { name: /^Output settings/ })).toContainText("Picture's shape");
  let request = page.waitForRequest(r => new URL(r.url()).pathname === "/api/jobs" && r.method() === "POST");
  let reply = page.waitForResponse(r => new URL(r.url()).pathname === "/api/jobs" && r.request().method() === "POST");
  await page.getByRole("button", { name: /^let it rip$/i }).click();
  expect((await request).postDataJSON()).not.toHaveProperty("aspectRatio");
  const kept = (await (await reply).json()) as { id: string };
  expect(((await (await page.request.get(`/api/jobs/${kept.id}`)).json()) as { payload: unknown }).payload).toMatchObject({ aspectRatio: "9:16", keepShape: { width: 540, height: 960 } });
  expect((await sentFor(page, kept.id)).image_size).toEqual({ width: 1088, height: 1920 });
  // A shape picked wins.
  const again = await createOutput(page);
  await again.getByRole("radiogroup", { name: "Native aspect ratio" }).getByRole("radio", { name: "Square · 1:1" }).click();
  await again.getByRole("button", { name: "Done", exact: true }).click();
  await page.getByLabel("Prompt", { exact: true }).fill("make the light cooler");
  request = page.waitForRequest(r => new URL(r.url()).pathname === "/api/jobs" && r.method() === "POST");
  reply = page.waitForResponse(r => new URL(r.url()).pathname === "/api/jobs" && r.request().method() === "POST");
  await page.getByRole("button", { name: /^let it rip$/i }).click();
  expect((await request).postDataJSON()).toMatchObject({ aspectRatio: "1:1" });
  expect((await sentFor(page, ((await (await reply).json()) as { id: string }).id)).image_size).toEqual({ width: 1920, height: 1920 });
});
