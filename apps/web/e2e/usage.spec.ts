import { expect, test, type Page } from "./test";
import { expectSpent, openInspector, shotDir, snap } from "./shot";
import { wipeUsageEntries } from "./wipe-usage";
import { plannerSetup, seedPlan } from "./planner-fixture";
import { seedEditorMedia } from "./editor-fixture";

const dir = shotDir("usage");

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
    data: {
      onboarded: true,
      storage: { kind: "local", localDir: "files" },
      retentionDays: 14,
    },
  });
}

test("usage empty state", async ({ page }, info) => {
  await onboard(page);
  wipeUsageEntries();
  await page.route("**/api/history?*", route => route.fulfill({ json: { items: [], nextCursor: null, summary: { microUsd: 0, estimated: false, takes: 0, failed: 0, noCharge: true }, daily: [], accuracy: [] } }));
  await page.goto("/usage");
  await expect(page.getByRole("heading", { name: /^history$/i })).toBeVisible();
  await expect(page.getByText("No takes yet.")).toBeVisible();
  await expect(page.locator("[data-history-summary]")).toContainText(/This week \$0\.00/);
  await expect(page.locator(".page-fit, .tab-chevron, [data-usage-summary]")).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Range", exact: true })).toContainText("7 days");
  const body = await page.locator("main").innerText();
  expect(body.toLowerCase()).not.toMatch(/price unavailable/);
  await snap(page, dir, info, "usage-empty");
});

test("finished fake job reports actual cost in the ledger and header", async ({ page }, info) => {
  test.setTimeout(120_000);
  await onboard(page);
  // The take runs on a Fal model, whose actual cost is read from Fal's (fake) bill with a billing key. The draft check and
  // auto tags run on Replicate models, which never report a cost, so they are off here.
  await page.request.put("/api/settings", {
    data: {
      onboarded: true,
      replicateKey: "fake-token",
      falKey: "fake-token",
      billingKeys: { fal: "fake-token" },
      autoTagNewItems: false,
      qa: { autoReshoot: false, floor: 70, maxReshoots: 2, checkEveryDraft: false },
      storage: { kind: "local", localDir: "files" },
      retentionDays: 14,
      modelRoles: MEDIUM_ROLES,
    },
  });
  wipeUsageEntries();
  await page.goto("/generate");
  await expectSpent(page, /Spent/);
  await page.getByLabel(/^prompt$/i).fill(`A paper boat in the rain ${Date.now()}`);
  const started = page.waitForResponse(response => new URL(response.url()).pathname === "/api/jobs" && response.request().method() === "POST");
  await page.getByRole("button", { name: /^let it rip$/i }).click();
  const { id: startedId } = await (await started).json() as { id: string };
  await expect(page.getByText("Ready", { exact: true }).first()).toBeVisible({ timeout: 60_000 });
  const completed = await (await page.request.get(`/api/jobs/${startedId}`)).json() as { result: { assetId: string } };
  const named = await page.request.put(`/api/library/generated/${completed.result.assetId}`, { data: { name: "Paper boat in rain" } });
  expect(named.ok()).toBe(true);
  // The bill is read a few seconds after the call.
  await expect.poll(async () => {
    const usage = (await (await page.request.get("/api/usage")).json()) as { estimated: boolean; rows: Array<{ costSource: string }> };
    return usage.rows.length > 0 && !usage.estimated ? true : JSON.stringify(usage.rows);
  }, { timeout: 30_000 }).toBe(true);
  await page.goto("/usage");
  await expect(page.getByText("No takes yet.")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Daily spend", exact: true })).toHaveCount(0);
  await expect(page.locator("[data-history-summary]")).toContainText(/\d+ takes?/);
  const takeRow = page.locator(`[data-history-row='${startedId}']`);
  await expect(takeRow).toBeVisible();
  // One fixed-height row per take (`.history-row`), however long its name, model or cost.
  expect((await takeRow.boundingBox())?.height).toBe(60);
  await expect(takeRow).toContainText("Paper boat in rain");
  await expect.poll(() => takeRow.locator(".history-thumb").evaluate(node => {
    const image = node.querySelector("img");
    const clip = node.querySelector("video");
    return Boolean(image?.naturalWidth || (clip && clip.readyState >= 2));
  })).toBe(true);
  await snap(page, dir, info, "usage-populated");
  await page.getByRole("button", { name: "Chart", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Daily spend", exact: true })).toBeVisible();
  await page.getByText("Chart data", { exact: true }).click();
  const chart = page.getByRole("table");
  await expect(chart).toBeVisible();
  await expect(chart.getByRole("columnheader", { name: "Cost", exact: true })).toBeVisible();
  await snap(page, dir, info, "usage-chart");
  const ledgerCost = page.locator(`[data-history-row='${startedId}']`);
  await expect(ledgerCost).toBeVisible();
  await expect(ledgerCost.locator("[data-history-cost]")).toHaveText(/^\$\d/);
  const body = await page.locator("main").innerText();
  expect(body.toLowerCase()).not.toMatch(/price unavailable/);
  await expectSpent(page, /Spent \$\d/);
  expect(body).not.toContain("No price listed");
  expect(body).not.toMatch(/\best\./);
  const rows = (await (await page.request.get("/api/usage")).json()).rows as Array<{ jobId: string; provider: string }>;
  expect(rows.every(row => row.jobId && row.provider)).toBe(true);
  const link = ledgerCost.getByRole("link");
  const href = await link.getAttribute("href");
  const jobId = new URL(href!, "http://localhost").searchParams.get("job")!;
  const job = await page.request.get(`/api/jobs/${encodeURIComponent(jobId)}`);
  expect(job.ok()).toBe(true);
  expect((await job.json()).id).toBe(jobId);
  await link.click();
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await expect(inspector).toContainText(jobId);
  await expect(inspector.getByRole("tab", { name: "Review" })).toHaveAttribute("aria-selected", "true");
  await snap(page, dir, info, "usage-review");
  await inspector.getByRole("tab", { name: "Sent" }).click();
  await expect(inspector.locator("[data-sent-panel]")).toContainText("A paper boat in the rain");
  const open = inspector.getByRole("link", { name: "Open in Create", exact: true });
  await expect(open).toHaveAttribute("href", new RegExp(`job=${jobId}`));
  await snap(page, dir, info, "usage-after-job");
  await open.click();
  await expect(page).toHaveURL(new RegExp(`/generate\\?.*job=${jobId}`));
  await expect(page.locator(`[data-take='${jobId}']`)).toBeVisible();
});

test("History keeps its controls while loading and recovers from a failed read", async ({ page }, info) => {
  await onboard(page);
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/history?range=*", async route => {
    await pending;
    await route.fulfill({ status: 503, json: {} });
  }, { times: 1 });
  await page.goto("/usage");
  try {
    await expect(page.getByRole("combobox", { name: "Range", exact: true })).toBeVisible();
    await expect(page.getByText("Loading history…", { exact: true })).toBeVisible();
    await snap(page, dir, info, "usage-loading");
  } finally { release(); }
  await expect(page.getByText("History could not be loaded.", { exact: true })).toBeVisible();
  await snap(page, dir, info, "usage-error");
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(page.getByText("History could not be loaded.", { exact: true })).toHaveCount(0);
  await expect(page.locator("[data-history-summary]")).toContainText(/\d+ takes?/);
  await page.getByRole("combobox", { name: "Range", exact: true }).click();
  await page.getByRole("option", { name: "All time", exact: true }).click();
  await expect(page).toHaveURL(/range=all/);
  await expect(page.locator("[data-history-summary]")).toContainText("All time");
});

test("History opens a saved plan and export in their exact projects", async ({ page }) => {
  test.setTimeout(120_000);
  await plannerSetup(page);
  const brief = "[plan] A boat crosses a rainy city.";
  const plan = await seedPlan(page, brief);
  const planId = (plan.jobs as Array<{ id: string; kind: string }>).find(job => job.kind === "plan")?.id;
  expect(planId).toBeTruthy();
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await page.goto(`/usage?job=${planId}`);
  await inspector.getByRole("link", { name: "Open in Planner", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/planner\\?project=${plan.project.id}&job=${planId}`));
  // The link points the Inspector at the plan's review (a dot on its toggle); the person opens it.
  await expect(page.getByRole("button", { name: "Inspector", exact: true })).toHaveAttribute("data-attention", "true");
  await openInspector(page);
  await expect(inspector.getByRole("tab", { name: "Review" })).toHaveAttribute("aria-selected", "true");
  await inspector.getByRole("tab", { name: "Sent" }).click();
  await expect(inspector.locator("[data-sent-panel]")).toContainText(brief);

  const editId = await seedEditorMedia(page, false, 1);
  const response = await page.request.post("/api/editor", { data: { action: "export", projectId: editId, groupId: `history-${Date.now()}` } });
  expect(response.ok(), await response.text()).toBe(true);
  const { id: exportId } = await response.json() as { id: string };
  await expect.poll(async () => (await (await page.request.get(`/api/jobs/${exportId}`)).json()).status, { timeout: 45_000 }).toBe("succeeded");
  const { result } = await (await page.request.get(`/api/jobs/${exportId}`)).json() as { result: { assetId: string } };
  await page.goto(`/usage?job=${exportId}`);
  await inspector.getByRole("link", { name: "Open in Editor", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/editor\\?project=${editId}&job=${exportId}`));
  await openInspector(page);
  await expect(inspector.getByRole("tab", { name: "Review" })).toHaveAttribute("aria-selected", "true");
  await expect(inspector.getByRole("link", { name: "Download", exact: true })).toHaveAttribute("href", `/api/media/${result.assetId}?download=1`);
});
