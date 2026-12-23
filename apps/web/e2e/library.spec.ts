import { readFileSync } from "node:fs";
import { closeCreateInspector, createOutput, createSection } from "./shot";
import { seedAssetReference, seedAssetWorkspace } from "./assets-fixture";
import { expect, test, type Page } from "./test";
import { shotDir, snap } from "./shot";

const dir = shotDir("library");

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  "base64",
);

const MEDIUM_ROLES = {
  planner: "replicate:openai/gpt-5.4",
  image: "replicate:bytedance/seedream-4.5",
  imageEdit: "replicate:bytedance/seedream-4.5",
  videoPreview: "fal:alibaba/wan-3.0/reference-to-video",
  videoFinal: "replicate:kwaivgi/kling-v3-omni-video",
  qaVision: "replicate:google/gemini-3-pro",
  describe: "replicate:google/gemini-3-pro",
  depth: "fal:fal-ai/depth-anything-video",
  segment: "fal:fal-ai/sam-3/video",
  stemSplit: "fal:fal-ai/demucs",
  upscale: "replicate:topazlabs/video-upscale",
};

async function onboard(page: Page) {
  await page.request.put("/api/settings", {
    data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 },
  });
}

async function clearLibrary(page: Page) {
  const failed: string[] = [];
  let cursor: string | undefined;
  for (;;) {
    const url = cursor
      ? `/api/library/references?limit=200&cursor=${encodeURIComponent(cursor)}`
      : "/api/library/references?limit=200";
    const listed = await page.request.get(url);
    const data = (await listed.json()) as { items?: Array<{ id: string }>; nextCursor?: string | null };
    for (const row of data.items ?? []) {
      const gone = await page.request.delete(`/api/library/references/${row.id}`); if (!gone.ok()) failed.push(`${row.id} ${gone.status()} ${await gone.text()}`);
    }
    if (!data.nextCursor) break;
    cursor = data.nextCursor;
  }
  const clips = await page.request.get("/api/library/clips");
  for (const row of ((await clips.json()) as { items?: Array<{ id: string }> }).items ?? []) {
    const gone = await page.request.delete(`/api/library/references/${row.id}`);
    if (!gone.ok() && gone.status() !== 404) failed.push(`clip ${row.id} ${gone.status()}`);
  }
  cursor = undefined;
  for (;;) {
    const url = cursor
      ? `/api/library/generated?limit=200&cursor=${encodeURIComponent(cursor)}`
      : "/api/library/generated?limit=200";
    const listed = await page.request.get(url);
    const data = (await listed.json()) as { items?: Array<{ id: string }>; nextCursor?: string | null };
    for (const row of data.items ?? []) {
      await page.request.delete(`/api/library/generated/${row.id}`);
    }
    if (!data.nextCursor) break;
    cursor = data.nextCursor;
  }
  expect(failed, "library rows that could not be cleared").toEqual([]);
}

async function addPngs(page: Page, count: number) {
  const files = Array.from({ length: count }, (_, i) => ({
    name: `still-${i}.png`,
    mimeType: "image/png",
    buffer: PNG,
  }));
  await page.locator('input[type="file"]').setInputFiles(files);
  await expect(page.getByRole("button", { name: /^remove$/i })).toHaveCount(count);
}

test.beforeEach(async ({ page }) => {
  await onboard(page);
  await clearLibrary(page);
});

test("library empty state offers one add action", async ({ page }, info) => {
  await page.goto("/library?filter=references");
  await expect(page.getByRole("heading", { name: /^assets$/i })).toBeVisible();
  await expect(page.getByText("No references yet.")).toBeVisible();
  await expect(page.getByText("Add a character, a place, or a style pack.")).toBeVisible();
  await expect(page.getByRole("button", { name: /^upload$/i })).toBeVisible();
  await expect(page.locator(".btn-primary")).toHaveCount(1);
  await expect(page.getByRole("complementary", { name: /^inspector$/i })).toHaveCount(0);
  await snap(page, dir, info, "library-empty");
});

test("library empty state hides the inspector", async ({ page }, info) => {
  const leftoversDir = shotDir("library-2");
  await page.goto("/library?filter=references");
  await expect(page.getByText("No references yet.")).toBeVisible();
  await expect(page.getByRole("complementary", { name: /^inspector$/i })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Assets canvas" })).toBeVisible();
  await snap(page, leftoversDir, info, "library-empty-no-inspector");
});

test("library disables saving a style pack with two images", async ({ page }) => {
  await page.goto("/library?filter=references");
  await page.getByRole("button", { name: /^upload$/i }).click();
  await expect(page.getByRole("heading", { name: /^new reference$/i })).toBeVisible();
  await page.getByLabel(/^name$/i).fill("Pack");
  await page.getByRole("tab", { name: /^style$/i }).click();
  await addPngs(page, 2);
  await expect(page.getByRole("button", { name: /^save$/i })).toBeDisabled();
  await expect(page.getByText("A style pack needs 3 to 7 images.")).toBeVisible();
});

test("library saves a style pack with three images", async ({ page }, info) => {
  await page.goto("/library?filter=references");
  await page.getByRole("button", { name: /^upload$/i }).click();
  await page.getByLabel(/^name$/i).fill("Pack");
  await page.getByRole("tab", { name: /^style$/i }).click();
  await addPngs(page, 3);
  await page.getByRole("button", { name: /^save$/i }).click();
  await expect(page.getByRole("button", { name: "Pack Style" })).toHaveCount(1);
  await snap(page, dir, info, "library-style-pack");
});

test("library generated delete confirms and removes the card", async ({ page }) => {
  test.setTimeout(90_000);
  await page.request.put("/api/settings", {
    data: { replicateKey: "fake-token", falKey: "fake-token", modelRoles: MEDIUM_ROLES },
  });
  await page.goto("/generate?output=still");
  await page.getByLabel(/^prompt$/i).fill(`library delete ${Date.now()}`);
  const created = page.waitForResponse(response => new URL(response.url()).pathname === "/api/jobs" && response.request().method() === "POST");
  await page.getByRole("button", { name: /^let it rip$/i }).click();
  const createdBody = await (await created).json();
  const { id } = createdBody;
  expect(id, JSON.stringify(createdBody)).toBeTruthy();
  await expect(page.getByText("Ready")).toBeVisible({ timeout: 60_000 });
  const completed = await (await page.request.get(`/api/jobs/${encodeURIComponent(id)}`)).json();
  const assetId = completed.result?.assetIds?.[0] as string | undefined;
  expect(assetId).toBeTruthy();
  await page.goto(`/library/generated?id=${encodeURIComponent(assetId!)}`);
  const inspector = page.getByRole("complementary", { name: /inspector/i });
  await inspector.getByRole("button", { name: /^actions for /i }).click();
  await inspector.getByRole("menuitem", { name: /^delete$/i }).click();
  await expect(page.getByRole("heading", { name: /delete this still/i })).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: /^delete$/i }).click();
  await expect.poll(async () => (await page.request.get(`/api/library/generated/${encodeURIComponent(assetId!)}`)).status()).toBe(404);
  await expect(inspector).toHaveCount(0);
  // Its take leaves Create too, instead of staying there with a broken picture.
  const takes = page.waitForResponse(response => { const url = new URL(response.url()); return url.pathname === "/api/jobs" && response.request().method() === "GET"; });
  await page.goto("/generate?output=still");
  expect((await (await takes).json()).items.map((job: { id: string }) => job.id)).not.toContain(id);
  await expect(page.locator(`[data-take="${id}"]`)).toHaveCount(0);
});

test("library delete confirms and removes the card", async ({ page }) => {
  await page.goto("/library?filter=references");
  await page.getByRole("button", { name: /^upload$/i }).click();
  await page.getByLabel(/^name$/i).fill("Hero");
  await addPngs(page, 1);
  await page.getByRole("button", { name: /^save$/i }).click();
  const card = page.getByRole("button", { name: "Hero Character" });
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await expect(page.locator('.asset-grid .kit-card-select[aria-label="Hero Character"]')).toHaveCount(1);
  if (!await inspector.isVisible()) await card.click();
  await inspector.getByRole("button", { name: "Actions for Hero" }).click();
  await inspector.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await expect(page.getByRole("heading", { name: /delete this reference/i })).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: /^delete$/i }).click();
  await expect(page.getByText("No references yet.")).toBeVisible();
});

test("generate attaches a character at strength 80", async ({ page }) => {
  test.setTimeout(90_000);
  await page.request.put("/api/settings", {
    data: { replicateKey: "fake-token", falKey: "fake-token", modelRoles: MEDIUM_ROLES },
  });
  const up = await page.request.post("/api/uploads", {
    multipart: { file: { name: "hero.png", mimeType: "image/png", buffer: PNG } },
  });
  const uploaded = (await up.json()) as { assetId?: string };
  expect(uploaded.assetId).toBeTruthy();
  await page.request.post("/api/library/references", {
    data: { name: "Hero", kind: "character", notes: "", assetIds: [uploaded.assetId] },
  });
  await page.goto("/generate");
  await createSection(page, "Cast & references");
  await page.getByRole("button", { name: /^references$/i }).click();
  const dialog = page.getByRole("dialog", { name: /^references$/i });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Hero Character" }).click();
  const roleBox = dialog.getByRole("combobox", { name: /^role$/i });
  await roleBox.scrollIntoViewIfNeeded();
  await expect(roleBox).toHaveText(/character/i);
  await roleBox.click();
  await page.getByRole("option", { name: /^character$/i }).click({ force: true });
  await expect(dialog.getByLabel(/^strength$/i)).toHaveValue("80");
  await dialog.getByRole("button", { name: /^use 1$/i }).click();
  await expect(dialog).toHaveCount(0);
  await closeCreateInspector(page);
  await page.getByLabel(/^prompt$/i).fill(`walk with a face ${Date.now()}`);
  const rip = page.getByRole("button", { name: /^let it rip$/i });
  await expect(rip).toBeEnabled();
  const [req, res] = await Promise.all([
    page.waitForRequest((r) => r.url().includes("/api/jobs") && r.method() === "POST"),
    page.waitForResponse((r) => new URL(r.url()).pathname === "/api/jobs" && r.request().method() === "POST"),
    rip.click(),
  ]);
  // Stop the paid-looking job so it cannot hold the tool open for later tests.
  const started = (await res.json().catch(() => ({}))) as { id?: string };
  if (started.id) await page.request.post(`/api/jobs/${started.id}`);
  const body = req.postDataJSON() as { references?: Array<{ role: string; strength: number }> };
  expect(body.references?.[0]?.role).toBe("identity");
  expect(body.references?.[0]?.strength).toBe(0.8);
});

test("library shows tags and search finds by tag", async ({ page }, info) => {
  test.setTimeout(120_000);
  await page.request.put("/api/settings", {
    data: { replicateKey: "fake-token", falKey: "fake-token", modelRoles: MEDIUM_ROLES },
  });
  await page.goto("/generate?output=still");
  await page.getByLabel(/^prompt$/i).fill(`tag me ${Date.now()}`);
  const created = page.waitForResponse(response => new URL(response.url()).pathname === "/api/jobs" && response.request().method() === "POST");
  await page.getByRole("button", { name: /^let it rip$/i }).click();
  const createdBody = await (await created).json();
  const { id } = createdBody;
  expect(id, JSON.stringify(createdBody)).toBeTruthy();
  await expect(page.getByText("Ready")).toBeVisible({ timeout: 60_000 });
  await expect.poll(async () => (await (await page.request.get(`/api/jobs/${encodeURIComponent(id)}`)).json()).status, { timeout: 60_000 }).toBe("succeeded");
  const completed = await (await page.request.get(`/api/jobs/${encodeURIComponent(id)}`)).json();
  const assetId = completed.result?.assetIds?.[0];
  expect(assetId).toBeTruthy();
  await expect
    .poll(
      async () => {
        const res = await page.request.get("/api/library/generated?q=rain");
        const data = (await res.json()) as { items?: Array<{ id: string; tags?: string[] }> };
        return data.items?.find(row => row.id === assetId)?.tags ?? [];
      },
      { timeout: 60_000 },
    )
    .toEqual(expect.arrayContaining(["rain", "boat", "neon"]));
  await page.goto(`/library?filter=stills&q=rain&id=${encodeURIComponent(assetId)}`);
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  for (const tag of ["rain", "boat", "neon"]) await expect(inspector.getByText(tag, { exact: true })).toBeVisible();
  await snap(page, shotDir("library-3"), info, "library-tags");
});

test("make a still opens generate with the reference", async ({ page }) => {
  const name = `Still subject ${Date.now()}`;
  const up = await page.request.post("/api/uploads", {
    multipart: { file: { name: "hero.png", mimeType: "image/png", buffer: PNG } },
  });
  const uploaded = (await up.json()) as { assetId?: string };
  expect(uploaded.assetId).toBeTruthy();
  await page.request.post("/api/library/references", {
    data: { name, kind: "character", notes: "", assetIds: [uploaded.assetId] },
  });
  await page.goto("/library");
  await page.getByRole("button", { name: `${name} Character`, exact: true }).click();
  const still = page.getByRole("complementary", { name: /inspector/i }).getByRole("link", { name: /^make a still$/i });
  await expect(still).toBeVisible();
  await test.step("open the still with its output set", async () => {
    await still.click();
    await expect(page).toHaveURL(/output=still/, { timeout: 20_000 });
    const output = await createOutput(page);
    await expect(output.getByRole("combobox", { name: "Output", exact: true })).toHaveText(/Image/);
  });
  await test.step("keep the attached reference in Create", async () => {
    const references = await createSection(page, "Cast & references");
    await expect(references.getByRole("button", { name: `Remove ${name}`, exact: true })).toBeVisible();
  });
});

test("the library list scrolls when nothing is selected", async ({ page }) => {
  await page.goto("/library");
  await expect(page.getByRole("heading", { name: "Assets", exact: true })).toBeVisible();
  const overflow = await page.getByRole("region", { name: "Assets canvas" }).evaluate(element => getComputedStyle(element).overflowY);
  expect(overflow).toBe("auto");
});

test("Assets replaces the old pages with header filters and one inspector", async ({ page }) => {
  await page.goto("/library");
  const header = page.locator(".kit-canvas-header");
  const picker = header.getByRole("button", { name: "Asset type: All" });
  const narrow = await picker.isVisible();
  if (narrow) await picker.click();
  const filters = page.getByRole("tablist", { name: "Asset type" });
  await expect(filters.getByRole("tab")).toHaveText(["All", "Video", "Stills", "Audio", "References", "Cast"]);
  if (narrow) await page.getByRole("dialog", { name: "Asset filters" }).getByRole("button", { name: "Close" }).click();
  await expect(header.getByRole("button", { name: "Upload", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Assets canvas" }).getByRole("searchbox")).toHaveCount(0);
  await expect(page.locator(".page-fit, .tab-chevron, .asset-grid .asset-menu")).toHaveCount(0);
  for (const [legacy, filter] of [["generated?kind=clip", "video"], ["audio", "audio"], ["avatars", "cast"]]) {
    await page.goto(`/library/${legacy}`);
    await expect(page).toHaveURL(new RegExp(`/library\\?filter=${filter}(?:&|$)`));
  }
});

test("Assets shows real mixed media and links selected pictures to the project", async ({ page }, info) => {
  const fixture = await seedAssetWorkspace(page);
  const made = await page.request.post("/api/planner", { data: { action: "create-project" } });
  expect(made.ok()).toBe(true);
  const { id: projectId } = await made.json() as { id: string };
  const shot = await page.request.post("/api/planner", { data: { action: "add-shot", projectId } });
  expect(shot.ok()).toBe(true);
  const { id: shotId } = await shot.json() as { id: string };
  const patch = await page.request.post("/api/planner", { data: { action: "patch-shot", projectId, shotId, patch: { startFrom: "image", cut: "hard", startImageAssetId: fixture.window.picture } } });
  expect(patch.ok()).toBe(true);
  await page.addInitScript(id => sessionStorage.setItem("riff.project", id), projectId);
  await page.goto("/library");
  const grid = page.locator(".asset-grid");
  // Another width's run may have left its own copies of the same files (Download selected keeps them), so the checks take
  // the first card of each name.
  await expect(grid.getByRole("button", { name: "Stage rehearsal" }).first()).toBeVisible();
  await expect(grid.getByRole("button", { name: "Room tone" }).first()).toBeVisible();
  const windowCard = grid.getByRole("button", { name: "Window light Location" });
  await expect(windowCard.first()).toBeVisible();
  await expect(grid.locator(".kit-card", { hasText: "Stage rehearsal" }).first().locator(".asset-duration")).toContainText("0:04");
  for (const name of ["Window light", "Stage colours", "Ink outlines", "Colour wash"]) {
    const picture = grid.locator(".kit-card", { hasText: name }).first().locator("img");
    await expect.poll(() => picture.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  }
  await snap(page, dir, info, "populated");
  await windowCard.first().click();
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await expect(inspector.getByRole("link", { name: "Shot 1", exact: true })).toHaveAttribute("href", new RegExp(`shot=${shotId}`));
  await inspector.getByRole("button", { name: "Use as scene", exact: true }).click();
  await expect(inspector.getByRole("button", { name: "In scene", exact: true })).toBeDisabled();
  await inspector.getByRole("button", { name: "Add to cast", exact: true }).click();
  await expect(inspector.getByRole("button", { name: "In cast", exact: true })).toBeDisabled();
  await snap(page, dir, info, "inspector");
  await page.keyboard.press("]");
  await expect(inspector).toHaveCount(0);
  await page.keyboard.press("]");
  await expect(inspector).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth)).toBe(true);
  await page.keyboard.press("]");
  const mobileSearch = page.getByRole("button", { name: "Search assets", exact: true });
  if (await mobileSearch.isVisible()) await mobileSearch.click();
  const search = page.getByRole("searchbox", { name: "Search assets" });
  await search.fill("Stage rehearsal");
  await search.press("Enter");
  await expect(page).toHaveURL(/q=Stage\+rehearsal/);
  await expect(grid.getByRole("button", { name: "Stage rehearsal" }).first()).toBeVisible();
  await expect(windowCard).toHaveCount(0);
  await page.getByRole("button", { name: "Asset tools", exact: true }).click();
  await page.getByRole("menuitem", { name: "Select items", exact: true }).click();
  await page.getByRole("button", { name: "Select page", exact: true }).click();
  await page.getByRole("button", { name: "Delete selected", exact: true }).click();
  await page.getByRole("dialog", { name: /^Delete (this clip|\d+ items)\?$/ }).getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText("No matches.", { exact: true })).toBeVisible();
});

test("Assets keeps the header while loading and retries an error", async ({ page }, info) => {
  await seedAssetReference(page, "Retry light");
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/library/collection?*", async route => {
    await held;
    await route.fulfill({ status: 503, json: {} });
  }, { times: 1 });
  await page.goto("/library?filter=references");
  try {
    await expect(page.getByRole("button", { name: "Upload", exact: true })).toBeVisible();
    await expect(page.getByText("Loading assets…", { exact: true })).toBeVisible();
    await snap(page, dir, info, "loading");
  } finally { release(); }
  await expect(page.getByText("Assets could not be loaded.", { exact: true })).toBeVisible();
  await snap(page, dir, info, "error");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("button", { name: "Retry light Location", exact: true })).toBeVisible();
});

test("Download selected saves one zip of the picked files", async ({ page }, info) => {
  await seedAssetWorkspace(page);
  await page.goto("/library");
  const grid = page.locator(".asset-grid");
  await expect(grid.getByRole("button", { name: "Stage rehearsal" }).first()).toBeVisible();
  await page.getByRole("button", { name: "Asset tools", exact: true }).click();
  await page.getByRole("menuitem", { name: "Select items", exact: true }).click();
  const download = page.getByRole("button", { name: "Download selected", exact: true });
  await expect(download).toBeDisabled();
  // Another width's run may have seeded the same files first.
  await grid.getByRole("button", { name: "Stage rehearsal", exact: true }).first().click();
  await grid.getByRole("button", { name: "Ink outlines Location", exact: true }).first().click();
  await expect(page.getByRole("group", { name: "Asset selection" }).getByRole("status")).toHaveText("2 selected");
  await expect(download).toBeEnabled();
  await snap(page, dir, info, "download-selected", false);
  const saved = page.waitForEvent("download");
  await download.click();
  const file = await saved;
  expect(file.suggestedFilename()).toMatch(/^riff-assets-\d{4}-\d{2}-\d{2}\.zip$/);
  const zip = readFileSync((await file.path())!);
  // The central directory, as unzip reads it: the clip and the style pack's pictures, under the names they show as.
  const eocd = zip.length - 22;
  expect(zip.readUInt32LE(eocd)).toBe(0x06054b50);
  const names: string[] = [];
  for (let i = 0, at = zip.readUInt32LE(eocd + 16); i < zip.readUInt16LE(eocd + 10); i++) {
    const nameLen = zip.readUInt16LE(at + 28);
    names.push(zip.subarray(at + 46, at + 46 + nameLen).toString("utf8"));
    at += 46 + nameLen + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  expect(names[0]).toBe("Stage rehearsal.mp4");
  expect(names.length).toBeGreaterThan(1);
  expect(names.slice(1).every(name => /^Ink outlines( \(\d+\))?\.(png|jpg|webp)$/.test(name))).toBe(true);
  await expect(page.getByText(/as a zip\. You can keep working\./)).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth)).toBe(true);
});
