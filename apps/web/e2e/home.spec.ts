import { expect, test, type Page } from "./test";
import { closePlanOptions, openPlanOptions, shotDir, snap } from "./shot";
import { seedHomeProjects } from "./home-fixture";
import { studioClipBytes } from "./create-fixture";
import { PLANNER_ROLES } from "./planner-fixture";

async function boxes(page: Page) {
  return page.locator("textarea").evaluateAll((els) => els.map((e) => (e as HTMLTextAreaElement).value).join("|"));
}

const dir = shotDir("home");

test.beforeEach(async ({ page }) => {
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 } });
});

test("a template opens Planner with its idea filled in", async ({ page }, info) => {
  await page.goto("/");
  await snap(page, dir, info, "empty");
  await page.locator("[data-home-context]").getByRole("button", { name: "Explainer" }).click();
  await expect(page).toHaveURL(/\/planner/);
  await expect.poll(() => boxes(page)).toMatch(/calm explainer/i);
});

test("a vertical template sets the plan options without spending", async ({ page }) => {
  const created = await page.request.post("/api/planner", { data: { action: "create-project" } });
  expect(created.ok()).toBe(true);
  const { id: projectId } = await created.json() as { id: string };
  const shot = await page.request.post("/api/planner", { data: { action: "add-shot", projectId } });
  expect(shot.ok()).toBe(true);
  await page.goto("/");
  await page.getByRole("button", { name: "UGC ad", exact: true }).click();
  await expect(page.getByRole("tab", { name: "Script" })).toHaveAttribute("aria-selected", "true");
  // The chip shows the plan's options. On phones it is hidden from the header (Plan options is the first item in Plan tools there),
  // so it is read where it is, not by its visible role.
  await expect(page.locator("[data-plan-options] .kit-plan-chip")).toContainText("9:16");
  await expect.poll(() => boxes(page)).toMatch(/5 shots/);
});

test("a pasted script offers to plan it, and the words travel with it", async ({ page }) => {
  await page.goto("/");
  const script = "SCENE 1. A boat leaves the harbour at dawn.\nSCENE 2. The boat meets a storm.\nSCENE 3. The boat reaches the far shore.";
  await page.getByRole("textbox", { name: /describe what you want to make/i }).fill(script);
  const line = page.locator("[data-home-context]");
  await expect(line).toContainText(/Reads like 3 shots/);
  await line.getByRole("button", { name: /plan it instead/i }).click();
  await expect(page).toHaveURL(/\/planner/);
  await expect.poll(() => boxes(page)).toMatch(/A boat leaves the harbour at dawn/);
});

test("the summary chip opens the output options and there is one primary action", async ({ page }, info) => {
  await page.goto("/");
  const chip = page.getByRole("button", { name: "Output options" });
  await expect(chip).toContainText("Auto");
  await chip.click();
  const dialog = page.getByRole("dialog", { name: /output options/i });
  await expect(dialog.getByRole("tab", { name: "Still" })).toBeVisible();
  await expect(dialog.getByRole("tab", { name: "Sequence" })).toBeVisible();
  await snap(page, dir, info, "options");
  await dialog.getByRole("button", { name: /^close/i }).click();
  await expect(page.locator(".btn-primary")).toHaveCount(1);
});

test("the composer has one surface and Recent opens real projects", async ({ page }, info) => {
  await page.request.put("/api/settings", { data: { replicateKey: "fake-token", falKey: "fake-token" } });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "What are we making?" })).toBeVisible();
  if (await page.locator(".home-recent .kit-card").count() === 0) await snap(page, dir, info, "empty-home");
  const { projectId } = await seedHomeProjects(page);
  await page.reload();
  const compose = page.getByRole("region", { name: "Compose" });
  const recent = page.getByRole("region", { name: "Recent projects" });
  await expect(compose.locator(".home-composer")).toHaveCount(1);
  await expect(compose.locator(".field-area, .panel .panel, .home-go-note")).toHaveCount(0);
  await expect(page.locator("[data-pane='project'], [data-pane='inspector'], .explore-recent, .recent-tag")).toHaveCount(0);
  await expect(recent.locator(".kit-card")).toHaveCount(3);
  await expect(recent.locator(".kit-status")).toHaveCount(3);
  const posters = recent.locator("img, video");
  await expect(posters).toHaveCount(2);
  await expect.poll(() => posters.evaluateAll(nodes => nodes.every(node => node instanceof HTMLImageElement ? node.naturalWidth > 0 : (node as HTMLVideoElement).readyState >= 2))).toBe(true);
  await expect(recent.locator(".home-project-initials")).toHaveCount(1);
  await snap(page, dir, info, "populated");
  await compose.getByRole("textbox").fill("SCENE 1. A boat leaves the harbour at dawn.\nSCENE 2. The boat reaches the far shore.");
  await expect(compose.getByRole("button", { name: "Let it rip" })).toBeEnabled();
  await expect(compose.locator("[data-price-line]")).toBeVisible();
  await expect(compose.locator("[data-home-context]")).toContainText("Reads like 2 shots");
  await snap(page, dir, info, "composer");
  await recent.getByRole("button", { name: "All projects" }).click();
  await expect(page.getByRole("dialog", { name: "Projects" })).toBeVisible();
  await page.keyboard.press("Escape");
  await recent.getByRole("button", { name: "Harbour light" }).click();
  await expect(page).toHaveURL(new RegExp(`/planner\\?project=${projectId}`));
});

test("sequence opens Script with the original brief", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Output options" }).click();
  const options = page.getByRole("dialog", { name: "Output options" });
  await options.getByRole("tab", { name: "Sequence" }).click();
  await options.getByRole("button", { name: "Close" }).click();
  await page.getByRole("textbox", { name: /describe what you want to make/i }).fill("A paper boat crosses a quiet pool.");
  await page.getByRole("button", { name: "Let it rip" }).click();
  await expect(page.getByRole("tab", { name: "Script" })).toHaveAttribute("aria-selected", "true");
  await expect.poll(() => boxes(page)).toMatch(/A paper boat crosses a quiet pool/);
});

for (const output of ["video", "still"] as const) {
  test(`Home starts a ${output} take in the current project through Create`, async ({ page }) => {
    await page.request.put("/api/settings", { data: { replicateKey: "fake-token", falKey: "fake-token", autoTagNewItems: false } });
    const made = await page.request.post("/api/planner", { data: { action: "create-project" } });
    expect(made.ok()).toBe(true);
    const { id } = await made.json() as { id: string };
    await page.addInitScript(projectId => sessionStorage.setItem("riff.project", projectId), id);
    await page.goto("/");
    if (output === "still") {
      await page.getByRole("button", { name: "Output options" }).click();
      const options = page.getByRole("dialog", { name: "Output options" });
      await options.getByRole("tab", { name: "Still" }).click();
      await options.getByRole("button", { name: "Close" }).click();
    }
    const prompt = `A close-up of rain on a paper boat, ${output}.`;
    await page.getByRole("textbox", { name: /describe what you want to make/i }).fill(prompt);
    const start = page.waitForResponse(response => new URL(response.url()).pathname === "/api/jobs" && response.request().method() === "POST", { timeout: 20_000 });
    await page.getByRole("button", { name: "Let it rip" }).click();
    const response = await start;
    expect(response.ok(), await response.text()).toBe(true);
    expect(response.request().postDataJSON()).toMatchObject({ projectId: id, prompt });
    expect(await response.json()).toMatchObject({ kind: output === "still" ? "image" : "video" });
    await expect(page).toHaveURL(new RegExp(`/generate\\?output=${output}`));
  });
}

test("Recent shows a recoverable loading and error state", async ({ page }, info) => {
  const made = await page.request.post("/api/planner", { data: { action: "create-project" } });
  expect(made.ok()).toBe(true);
  await page.goto("/");
  const recent = page.getByRole("region", { name: "Recent projects" });
  let finish!: () => void;
  const held = new Promise<void>(resolve => { finish = resolve; });
  await page.route("**/api/planner", async route => {
    await held;
    await route.fulfill({ status: 503, json: {} });
  });
  await recent.getByRole("button", { name: /^Untitled \d+$/ }).first().click();
  try {
    await expect(recent.getByRole("status")).toHaveText("Opening project…");
    await snap(page, dir, info, "loading");
  } finally { finish(); }
  await expect(recent.getByRole("alert")).toContainText("That project could not be opened");
  await snap(page, dir, info, "error");
  await page.unroute("**/api/planner");
  await recent.getByRole("button", { name: /^Untitled \d+$/ }).first().click();
  await expect(page).toHaveURL(/\/planner\?project=/);
});

test("Home's output options choose Quality, then a model of that quality, for this job only", async ({ page }) => {
  await page.request.put("/api/settings", { data: { replicateKey: "fake-token", falKey: "fake-token" } });
  await page.goto("/");
  await page.getByRole("button", { name: "Output options" }).click();
  const dialog = page.getByRole("dialog", { name: /output options/i });
  await dialog.getByRole("tab", { name: "Still" }).click();
  await expect(dialog.getByRole("link", { name: /Change models in Settings/ })).toHaveCount(0);
  await dialog.getByRole("combobox", { name: "Quality", exact: true }).click();
  await page.getByRole("option", { name: "Low", exact: true }).click();
  await dialog.getByRole("combobox", { name: "Model", exact: true }).click();
  await expect(page.getByRole("option").first()).toBeVisible();
  const names = await page.getByRole("option").allInnerTexts();
  await page.keyboard.press("Escape");
  expect(names.length).toBeGreaterThan(0);
  for (const name of names) expect(name).toMatch(/Qwen Image 3|Settings default/);
  await expect(dialog.getByRole("combobox", { name: "Quality", exact: true })).toContainText("Low");
  // The button on Home then names the model chosen.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: /^Output options/ })).toContainText("Qwen Image 3");
});

/** A portrait photo kept as a Library reference, so the Picker lists it by name. */
async function portraitReference(page: Page, name: string) {
  const { default: sharp } = await import("sharp");
  const png = await sharp({ create: { width: 600, height: 1000, channels: 3, background: "#c06030" } }).png().toBuffer();
  const up = await page.request.post("/api/uploads", { multipart: { file: { name: `${name}.png`, mimeType: "image/png", buffer: png } } });
  expect(up.ok(), await up.text()).toBe(true);
  const { assetId } = (await up.json()) as { assetId: string };
  const made = await page.request.post("/api/library/references", { data: { name, kind: "character", notes: "", assetIds: [assetId] } });
  expect(made.ok(), await made.text()).toBe(true);
  return assetId;
}

async function attachReference(page: Page, name: string) {
  await page.getByRole("button", { name: "Attach references", exact: true }).click();
  const picker = page.getByRole("dialog", { name: /^references$/i });
  await picker.getByRole("button", { name: `${name} Character` }).click();
  await picker.getByRole("button", { name: /^use 1$/i }).click();
  await expect(picker).toBeHidden();
}

async function addClip(page: Page, name: string) {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Add clips", exact: true }).click();
  await (await chooser).setFiles({ name: `${name}.mp4`, mimeType: "video/mp4", buffer: studioClipBytes("apps/web/public/styles/realistic.webp") });
  await expect(page.locator("[data-home-media='clip']").filter({ hasText: name })).toBeVisible({ timeout: 30_000 });
}

test("a photo brought on Home leads the starts, sets the shape, and the plan's first shot starts from the photo itself", async ({ page }, info) => {
  test.setTimeout(180_000);
  await page.request.put("/api/settings", { data: { replicateKey: "fake-token", falKey: "fake-token" } });
  await page.request.post("/api/planner", { data: { action: "reset" } });
  const name = `Maya ${Date.now()}`;
  const photoId = await portraitReference(page, name);
  await page.goto("/");
  const line = page.locator("[data-home-context]");
  // Nothing brought: the six starts, and no line about media.
  await expect(line.getByRole("button")).toHaveText(["UGC ad", "Influencer", "Explainer", "Music video", "Product demo", "Short story"]);
  await expect(page.locator("[data-home-media-line]")).toHaveCount(0);
  await attachReference(page, name);
  await expect(page.locator("[data-home-media='picture']")).toContainText(name);
  // One photo: bringing it to life comes first, and an explainer is not offered.
  await expect(line.getByRole("button")).toHaveText(["Bring a photo to life", "Product demo", "UGC ad", "Short story", "Influencer", "Music video"]);
  const media = page.locator("[data-home-media-line]");
  // Bringing it to life moves the photo itself, so its first shot needs no picture made.
  await expect(media).toHaveText("Your photo is the first frame: the first shot moves it just as it is, so no picture is made or paid for that shot.");
  // The line follows the start in view.
  await line.getByRole("button", { name: "Product demo", exact: true }).hover();
  await expect(media).toHaveText("Your photo is the product, kept as pictured in every shot that shows it.");
  // A tall photo makes a tall picture or film, where the model offers shapes. The test video model sets its own shape, so
  // Video has no Aspect to set; Still lists 9:16 and takes it.
  await page.getByRole("button", { name: "Output options" }).click();
  const outputs = page.getByRole("dialog", { name: /output options/i });
  await outputs.getByRole("tab", { name: "Still" }).click();
  await expect(outputs.getByRole("combobox", { name: "Aspect" })).toContainText("9:16");
  await outputs.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByRole("button", { name: "Output options" })).toContainText("Still · 9:16");
  await snap(page, dir, info, "photo-brought");
  await line.getByRole("button", { name: "Bring a photo to life", exact: true }).click();
  await expect(page).toHaveURL(/\/planner/);
  await expect.poll(() => boxes(page)).toMatch(/Bring my photo to life/);
  const brought = page.locator("[data-plan-media]");
  await expect(brought).toContainText(name);
  await expect(brought).toContainText("Your photo is the first frame");
  await expect(page.locator("[data-plan-options] .kit-plan-chip")).toContainText("9:16");
  await snap(page, dir, info, "photo-plan");
  // Plan options offers the formats that suit the photo, the chosen one first.
  await openPlanOptions(page);
  const options = page.getByRole("dialog", { name: "Plan options", exact: true });
  await expect(options.getByRole("group", { name: "Format" }).getByRole("button")).toHaveText(["Bring a photo to life", "Product demo", "UGC ad", "Short story", "Influencer", "Music video"]);
  await expect(options.getByRole("button", { name: "Bring a photo to life", exact: true })).toHaveAttribute("aria-pressed", "true");
  await closePlanOptions(page);
  // The plan takes the photo with it and asks for its first shot to start from it, planned on the test models.
  await page.request.put("/api/settings", { data: { modelRoles: PLANNER_ROLES } });
  const planned = page.waitForRequest(request => new URL(request.url()).pathname === "/api/planner" && request.method() === "POST" && (request.postDataJSON() as { action?: string }).action === "plan");
  await page.getByRole("button", { name: /^let it rip/i }).click();
  // The plan's price says the first shot needs no picture.
  const ask = page.getByRole("dialog", { name: /^confirm generation$/i });
  await expect(ask).toContainText("Shot 1 starts from your photo as it is, so no picture is made or paid for it.");
  await ask.getByRole("button", { name: /^let it rip$/i }).click();
  const body = (await planned).postDataJSON() as { format: string; starts?: Array<{ source: { id: string } }>; references?: Array<{ source: { id: string } }> };
  expect(body.format).toBe("photo-to-life");
  expect(body.starts).toHaveLength(1);
  expect(body.references?.some(use => use.source.id === body.starts![0]!.source.id)).toBe(true);
  // The first shot starts from the person's own photo, so no picture is made for it; the next shots keep its look.
  type Plan = { shots: Array<{ index: number; startFrom: string; startImageAssetId: string | null }> };
  await expect.poll(async () => ((await (await page.request.get("/api/planner")).json()) as Plan).shots.length, { timeout: 60_000 }).toBeGreaterThan(0);
  const first = ((await (await page.request.get("/api/planner")).json()) as Plan).shots.find(shot => shot.index === 0)!;
  expect([first.startFrom, first.startImageAssetId]).toEqual(["image", photoId]);
});

test("a product start makes the brought photo the product, so the plan does not ask for one", async ({ page }) => {
  test.setTimeout(120_000);
  await page.request.put("/api/settings", { data: { replicateKey: "fake-token", falKey: "fake-token" } });
  await page.request.post("/api/planner", { data: { action: "reset" } });
  const name = `Bottle ${Date.now()}`;
  await portraitReference(page, name);
  await page.goto("/");
  await attachReference(page, name);
  const line = page.locator("[data-home-context]");
  await line.getByRole("button", { name: "Product demo", exact: true }).click();
  await expect(page).toHaveURL(/\/planner/);
  await expect(page.locator("[data-plan-media]")).toContainText("Your photo is the product, kept as pictured in every shot that shows it.");
  // Plan options opens on what the format needs, and the product is already there.
  const options = page.getByRole("dialog", { name: "Plan options", exact: true });
  await expect(options).toBeVisible();
  const product = options.locator('[data-format-input="product"]');
  await expect(product).toContainText("The product", { timeout: 15_000 });
  await expect(product).not.toContainText("Needed");
});

test("clips brought on Home start a film in the Editor, in the order added, with a photo held between them", async ({ page }, info) => {
  test.setTimeout(180_000);
  await page.request.put("/api/settings", { data: { replicateKey: "fake-token", falKey: "fake-token" } });
  const name = `Sunset ${Date.now()}`;
  const photoId = await portraitReference(page, name);
  await page.goto("/");
  const line = page.locator("[data-home-context]");
  const media = page.locator("[data-home-media-line]");
  await addClip(page, "Beach");
  // One clip: only the start that cuts clips in, and Let it rip waits, saying why once there are words.
  await expect(line.getByRole("button")).toHaveText(["Cut my clips into a film"]);
  await expect(media).toHaveText("Your clip goes on the Editor’s timeline, ready to cut.");
  await page.getByRole("textbox", { name: /describe what you want to make/i }).fill("A day at the beach.");
  await expect(page.getByRole("button", { name: "Let it rip" })).toBeDisabled();
  await expect(line).toContainText("Clips start a film: pick how above.");
  await page.getByRole("textbox", { name: /describe what you want to make/i }).fill("");
  // A photo and another clip: clips and photos together, in the order they came.
  await attachReference(page, name);
  await addClip(page, "Pier");
  await addClip(page, "Spare");
  await page.getByRole("button", { name: "Remove Spare", exact: true }).click();
  await expect(page.locator("[data-home-media]")).toHaveCount(3);
  await expect(page.locator("[data-home-media]")).toHaveText([/Beach/, new RegExp(name), /Pier/]);
  await expect(line.getByRole("button")).toHaveText(["Mix my clips and photos"]);
  await expect(media).toHaveText("Your clips and photos go on the Editor’s timeline in the order you added them, and each photo holds for 3 seconds.");
  await snap(page, dir, info, "clips-brought");
  await line.getByRole("button", { name: "Mix my clips and photos", exact: true }).click();
  await expect(page).toHaveURL(/\/editor\?project=/, { timeout: 30_000 });
  const projectId = new URL(page.url()).searchParams.get("project")!;
  // Said once everything is on the timeline.
  await expect(page.locator("[data-editor-note]")).toContainText("Your clips and photos are on the timeline in the order you added them.", { timeout: 60_000 });
  await snap(page, dir, info, "clips-edit", false);
  type Shots = { shots: Array<{ media?: string; assetId: string | null; title: string }> };
  const shots = ((await (await page.request.get(`/api/editor?project=${projectId}`)).json()) as Shots).shots;
  expect(shots.map(shot => shot.media === "still" ? "photo" : "clip")).toEqual(["clip", "photo", "clip"]);
  expect(shots[1]!.assetId).toBe(photoId);
});
