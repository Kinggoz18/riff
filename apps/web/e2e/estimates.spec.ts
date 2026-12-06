import { seedCreateDraft } from "./create-fixture";
import { expect, test, type Page } from "./test";
import { createReview, shotDir, snap } from "./shot";
import { wipeUsageEntries } from "./wipe-usage";

const dir = shotDir("estimates");

const MEDIUM_ROLES = {
  planner: "replicate:deepseek-ai/deepseek-v3.1",
  image: "replicate:bytedance/seedream-4.5",
  imageEdit: "replicate:bytedance/seedream-4.5",
  videoPreview: "fal:alibaba/wan-3.0/reference-to-video",
  videoFinal: "replicate:kwaivgi/kling-v3-omni-video",
  qaVision: "replicate:google/gemini-3-flash",
  describe: "replicate:google/gemini-3-flash",
  depth: "fal:fal-ai/depth-anything-video",
  segment: "fal:fal-ai/sam-3/video",
  stemSplit: "fal:fal-ai/demucs",
  upscale: "replicate:topazlabs/video-upscale",
};

async function seed(page: Page, extra: Record<string, unknown> = {}) {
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
      ...extra,
    },
  });
}

test("PriceLine sits on every spending primary", async ({ page }, info) => {
  test.setTimeout(90_000);
  await seed(page);
  await page.goto("/generate");
  await expect(page.locator("[data-price-line]").first()).toBeVisible();
  await expect(page.locator("[data-price-line]").first()).toContainText(/~\$|No price listed|Full price unknown/);
  const draft = await seedCreateDraft(page);
  expect((await page.request.post(`/api/jobs/${draft.id}`, { data: { action: "use-take" } })).ok()).toBe(true);
  await page.goto("/generate");
  await (await createReview(page)).getByRole("button", { name: "Make it HD", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Confirm generation" }).locator("[data-price-line]")).toBeVisible();
  await page.goto("/planner");
  await expect(page.locator("[data-price-line]").first()).toBeVisible();
  await page.goto("/recast");
  await expect(page.locator("[data-price-line]").first()).toBeVisible();
  await snap(page, dir, info, "priceline-generate");
});

test("up to changes with caps and automatic reshoots", async ({ page }, info) => {
  // This is about reshoot caps; the check every draft gets has no listed price here, so it is left out of the sums.
  await seed(page, { autoTagNewItems: false, qa: { autoReshoot: false, floor: 70, maxReshoots: 2, checkEveryDraft: false }, budget: { perJobCalls: 8, perProjectCalls: 80, perJobRetries: 3, perProjectRetries: 24 } });
  const off = await page.request.get("/api/usage/estimate?kind=video&durationSec=4");
  const offBody = (await off.json()) as { oneTake: number; upTo: number };
  expect(offBody.upTo).toBeGreaterThan(offBody.oneTake);
  await page.request.put("/api/settings", { data: { qa: { autoReshoot: true, floor: 70, maxReshoots: 2, checkEveryDraft: false } } });
  const on = await page.request.get("/api/usage/estimate?kind=video&durationSec=4");
  const onBody = (await on.json()) as { oneTake: number; upTo: number };
  expect(onBody.upTo).toBeGreaterThan(offBody.upTo);
  await page.request.put("/api/settings", { data: { qa: { autoReshoot: true, floor: 70, maxReshoots: 1, checkEveryDraft: false }, budget: { perJobCalls: 3, perProjectCalls: 80, perJobRetries: 3, perProjectRetries: 24 } } });
  const capped = await page.request.get("/api/usage/estimate?kind=video&durationSec=4");
  const capBody = (await capped.json()) as { upTo: number };
  expect(capBody.upTo).toBeLessThan(onBody.upTo);
  await page.goto("/generate");
  await snap(page, dir, info, "up-to");
});

test("header total updates after a fake call and shows est.", async ({ page }, info) => {
  test.setTimeout(90_000);
  await seed(page, { autoTagNewItems: false });
  await page.goto("/generate");
  await expect(page.locator("[data-spent]").filter({ visible: true }).first()).toContainText(/Spent/);
  await page.getByLabel(/^prompt$/i).fill(`estimate boat [no-cost] ${Date.now()}`);
  await page.getByRole("button", { name: /^let it rip$/i }).click();
  await expect(page.locator("[data-spent]").filter({ visible: true }).first()).toContainText(/est\./, { timeout: 60_000 });
  await expect(page.getByText("Ready", { exact: true }).first()).toBeVisible({ timeout: 60_000 });
  await snap(page, dir, info, "spent-est");
});

test("est. clears when a reported cost settles", async ({ page }, info) => {
  test.setTimeout(90_000);
  // The preview model is a Fal one; with a key that may read Fal's bill, its cost settles from the (fake) bill after the call.
  // The draft check and auto tags run on Replicate models, whose costs stay estimates, so they are off here.
  await seed(page, { billingKeys: { fal: "fake-token" }, autoTagNewItems: false, qa: { autoReshoot: false, floor: 70, maxReshoots: 2, checkEveryDraft: false } });
  wipeUsageEntries();
  const empty = (await (await page.request.get("/api/usage")).json()) as { rows: unknown[] };
  expect(empty.rows, "ledger wipe").toHaveLength(0);
  await page.goto("/generate");
  await expect(page.locator("[data-spent]").filter({ visible: true }).first()).toContainText("Spent $0.00");
  await page.getByLabel(/^prompt$/i).fill(`estimate boat [cost] ${Date.now()}`);
  await page.getByRole("button", { name: /^let it rip$/i }).click();
  await expect(page.getByText("Ready", { exact: true }).first()).toBeVisible({ timeout: 60_000 });
  type Listed = { estimated: boolean; rows: Array<{ costSource: string; costMicroUsd: number; provider: string | null }> };
  const listed = async () => (await (await page.request.get("/api/usage")).json()) as Listed;
  // The bill is read a few seconds after the call; until then the row is settling and counts at its estimate.
  await expect.poll(async () => (await listed()).rows.filter((row) => row.provider === "fal").map((row) => row.costSource), { timeout: 30_000 }).toContain("reported");
  const settled = await listed();
  expect(settled.rows.find((row) => row.costSource === "reported")?.costMicroUsd, JSON.stringify(settled.rows)).toBe(200_000);
  await expect.poll(async () => { const now = await listed(); return now.estimated ? JSON.stringify(now.rows) : false; }, { timeout: 30_000 }).toBe(false);
  await expect(page.locator("[data-spent]").filter({ visible: true }).first()).toContainText(/Spent \$/, { timeout: 15_000 });
  await expect(page.locator("[data-spent]").filter({ visible: true }).first()).not.toContainText("est.", { timeout: 15_000 });
  await snap(page, dir, info, "spent-reported");
});

test("No price listed when a rate is missing", async ({ page }, info) => {
  await seed(page);
  const res = await page.request.get("/api/usage/estimate?kind=video&durationSec=4&missing=1");
  const body = (await res.json()) as { oneTake: number | null };
  expect(body.oneTake).toBeNull();
  await page.goto("/generate");
  await expect(page.locator("[data-price-line]").first()).toBeVisible();
  await snap(page, dir, info, "no-price-listed");
});

test("Recast never quotes a numeric bound with unknown input billing", async ({ page }) => {
  await seed(page);
  const response = await page.request.get("/api/usage/estimate?kind=recast&durationSec=2.2&motionGuide=advanced-face&hasReferences=1&hasAudio=1");
  expect(response.ok()).toBe(true);
  const plan = await response.json();
  expect(plan.oneTake).toBeNull();
  expect(plan.upTo).toBeNull();
  expect(plan.lines.map((line: { label: string }) => line.label)).toContain("QA");
  expect(plan.unknownReasons).toContain("The clip sent with this may be billed by the second as input; that part is not worked out");
  await page.goto("/recast");
  await expect(page.locator("[data-price-line]").first()).toHaveText("Full price unknown");
});
