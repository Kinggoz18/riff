import { createSection, closeCreateInspector, createLook, createReview } from "./shot";
import { expect, test, type Page } from "./test";
import { openInspector, shotDir, snap } from "./shot";

const dir = shotDir("qa-retries");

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

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  "base64",
);

function nonce(): string {
  return String(Date.now());
}

async function seedKeys(page: Page) {
  await page.request.put("/api/settings", {
    data: {
      onboarded: true,
      storage: { kind: "local", localDir: "files" },
      retentionDays: 14,
      replicateKey: "fake-token",
      falKey: "fake-token",
      modelRoles: MEDIUM_ROLES,
      qa: { autoReshoot: false, floor: 70, maxReshoots: 2 },
      recast: { autoRetry: false },
    },
  });
}

async function attachRef(page: Page, name: string) {
  const up = await page.request.post("/api/uploads", {
    multipart: { file: { name: "hero.png", mimeType: "image/png", buffer: PNG } },
  });
  const uploaded = (await up.json()) as { assetId?: string };
  expect(uploaded.assetId).toBeTruthy();
  await page.request.post("/api/library/references", {
    data: { name, kind: "character", notes: "", assetIds: [uploaded.assetId] },
  });
}

async function failOnReview(page: Page, name: string) {
  await attachRef(page, name);
  await page.goto("/generate");
  await createSection(page, "Cast & references"); await createSection(page, "Frames"); await createLook(page);
  await page.getByRole("button", { name: /^references$/i }).click();
  const dialog = page.getByRole("dialog", { name: /^references$/i });
  await dialog.getByRole("button", { name: `${name} Character` }).click();
  await dialog.getByRole("button", { name: /^use 1$/i }).click();
  await closeCreateInspector(page);
  await page.getByLabel(/^prompt$/i).fill(`retry take ${nonce()} [qa-fail]`);
  const created = page.waitForResponse(response => new URL(response.url()).pathname === "/api/jobs" && response.request().method() === "POST");
  await page.getByRole("button", { name: /^let it rip$/i }).click();
  const { id } = await (await created).json() as { id: string };
  await expect(page.getByText("Ready")).toBeVisible({ timeout: 60_000 });
  await createReview(page);
  return id;
}

test("Needs you opens the exact take with automatic reshoots off", async ({ page }, info) => {
  test.setTimeout(180_000);
  await seedKeys(page);
  const jobId = await failOnReview(page, `Off ${nonce()}`);
  await expect(page.getByText("Identity 69, under 70.")).toBeVisible({ timeout: 90_000 });
  await expect(page.getByText(/Reshooting/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^keep this take$/i })).toBeVisible();
  const original = await (await page.request.get(`/api/jobs/${jobId}`)).json() as { payload: { projectId: string } };
  const other = await page.request.post("/api/planner", { data: { action: "create-project" } });
  expect(other.ok()).toBe(true);
  const { id: otherProject } = await other.json() as { id: string };
  await page.evaluate(id => { sessionStorage.removeItem("riff.session"); sessionStorage.setItem("riff.project", id); }, otherProject);
  await page.goto("/usage");
  await page.getByRole("button", { name: /^Activity\b/ }).click();
  const activity = page.getByRole("dialog", { name: "Activity" });
  const link = activity.locator(`a[href*='job=${jobId}']`);
  await expect(link).toContainText("Needs you");
  await link.click();
  await expect(page).toHaveURL(new RegExp(`/generate\\?.*job=${jobId}`));
  await expect(page.locator(`[data-take='${jobId}'] button[aria-pressed=true]`)).toBeVisible();
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem("riff.project"))).toBe(original.payload.projectId);
  // The link points the Inspector at the take's review; on a phone the Inspector is a sheet the person opens.
  await openInspector(page);
  await expect(page.getByRole("complementary", { name: "Inspector" }).getByRole("tab", { name: "Review" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("button", { name: /^keep this take$/i })).toBeVisible();
  await snap(page, dir, info, "qa-auto-off");
  await page.getByRole("button", { name: "Keep this take", exact: true }).click();
  await expect(page.getByRole("button", { name: "Use this take", exact: true })).toBeVisible({ timeout: 30_000 });
});

test("turning automatic reshoots on runs to the cap with the why line", async ({ page }, info) => {
  test.setTimeout(240_000);
  await seedKeys(page);
  await page.request.put("/api/settings", { data: { qa: { autoReshoot: true, floor: 70, maxReshoots: 2 } } });
  await failOnReview(page, `On ${nonce()}`);
  await expect(page.getByText(/Identity 69, under 70\./)).toBeVisible({ timeout: 90_000 });
  await expect(page.getByText(/Reshooting · take 2 of 3/)).toBeVisible({ timeout: 90_000 });
  await expect(page.getByRole("button", { name: /^use this take$/i })).toBeVisible({ timeout: 180_000 });
  await snap(page, dir, info, "qa-auto-on");
});

test("keep this take stops the loop", async ({ page }, info) => {
  test.setTimeout(180_000);
  await seedKeys(page);
  await page.request.put("/api/settings", { data: { qa: { autoReshoot: true, floor: 70, maxReshoots: 2 } } });
  await failOnReview(page, `Keep ${nonce()}`);
  await expect(page.getByRole("button", { name: /^keep this take$/i })).toBeVisible({ timeout: 90_000 });
  await page.getByRole("button", { name: /^keep this take$/i }).click();
  await expect(page.getByRole("button", { name: /^use this take$/i })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/Reshooting/)).toHaveCount(0);
  await snap(page, dir, info, "qa-keep-take");
});

async function sessionVideoIds(page: Page) {
  const groupId = await page.evaluate(() => sessionStorage.getItem("riff.session"));
  expect(groupId).toBeTruthy();
  const response = await page.request.get(`/api/jobs?groupId=${encodeURIComponent(groupId!)}`);
  expect(response.ok()).toBe(true);
  const data = await response.json() as { items: Array<{ id: string; kind: string }> };
  return data.items.filter(job => job.kind === "video").map(job => job.id).sort();
}

test("use this take opens make it hd", async ({ page }, info) => {
  test.setTimeout(180_000);
  await seedKeys(page);
  await failOnReview(page, `Use ${nonce()}`);
  await expect(page.getByRole("button", { name: /^keep this take$/i })).toBeVisible({ timeout: 90_000 });
  await expect(page.getByRole("button", { name: /make it hd/i })).toHaveCount(0);
  const before = await sessionVideoIds(page);
  const keepRequest = page.waitForRequest(request => request.method() === "POST" && /\/api\/jobs\/[^/]+$/.test(new URL(request.url()).pathname) && request.postDataJSON()?.action === "keep-take");
  await page.getByRole("button", { name: /^keep this take$/i }).click();
  expect((await keepRequest).postDataJSON()).toEqual({ action: "keep-take" });
  await expect(page.getByRole("button", { name: /^use this take$/i })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: /make it hd/i })).toHaveCount(0);
  const approveRequest = page.waitForRequest(request => request.method() === "POST" && /\/api\/jobs\/[^/]+$/.test(new URL(request.url()).pathname) && request.postDataJSON()?.action === "use-take");
  await page.getByRole("button", { name: /^use this take$/i }).click();
  expect((await approveRequest).postDataJSON()).toEqual({ action: "use-take" });
  expect(await sessionVideoIds(page)).toEqual(before);
  await expect(page.locator("[data-take]")).toHaveCount(1, { timeout: 30_000 });
  await expect(page.getByRole("button", { name: /make it hd/i })).toBeEnabled();
  await snap(page, dir, info, "qa-use-take");
});
