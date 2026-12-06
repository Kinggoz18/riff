import { expect, test, type Page } from "./test";
import { FEATURES, TOOLS, catalogPageHref } from "../../../packages/core/src/tools/catalog.js";
import { shotDir, snap } from "./shot";

const dir = shotDir("explore");

async function onboard(page: Page) {
  await page.request.put("/api/settings", {
    data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 },
  });
}

test.beforeEach(async ({ page }) => {
  await onboard(page);
});

test("explore lists tools then features, and old feature urls redirect", async ({ page }, info) => {
  test.setTimeout(120_000);
  await page.goto("/explore");
  await expect(page.getByRole("heading", { name: /^tools and features$/i })).toBeVisible();
  await expect(page.getByRole("tab", { name: /^tools$/i })).toBeVisible();
  await expect(page.getByRole("tab", { name: /^features$/i })).toBeVisible();

  const main = page.locator("main");
  await expect(main.locator(".kit-canvas-header")).toHaveCount(1);
  await expect(main.locator(".explore-grid")).toHaveCount(1);
  await expect(main.locator(".tab-chevron, .explore-tools, .page-fit, [data-pane-toggle]")).toHaveCount(0);
  await expect(main.locator(".explore-grid .kit-card")).toHaveCount(TOOLS.length);
  await expect.poll(async () => main.locator(".explore-grid img").first().evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  for (const tool of TOOLS) {
    const tile = main.getByRole("link", { name: new RegExp(`^${tool.name}\\b`) }).first();
    await expect(tile, `${tool.id} tool tile`).toBeVisible();
    await expect(tile).toHaveAttribute("href", catalogPageHref(tool.id));
  }
  for (const feature of FEATURES) {
    await expect(main.getByRole("link", { name: new RegExp(`^${feature.name}\\b`) }), `${feature.id} not in Tools`).toHaveCount(0);
  }
  await snap(page, dir, info, "explore-tools");

  await page.getByRole("tab", { name: "Features", exact: true }).click();
  await expect(page.getByRole("tab", { name: "Features", exact: true })).toHaveAttribute("aria-selected", "true");
  await page.goto("/?row=features");
  await expect(page).toHaveURL(/\/explore\?row=features/);
  await expect(main.locator(".explore-grid .kit-card")).toHaveCount(FEATURES.length);
  for (const feature of FEATURES) {
    const tile = page.locator("main").getByRole("link", { name: new RegExp(`^${feature.name}\\b`) }).first();
    await expect(tile, `${feature.id} feature tile`).toBeVisible();
    await expect(tile).toHaveAttribute("href", catalogPageHref(feature.id));
  }
  await snap(page, dir, info, "explore-features");

  for (const tool of TOOLS) {
    const res = await page.goto(catalogPageHref(tool.id));
    expect(res?.ok(), `${tool.id} page`).toBeTruthy();
    await expect(page.getByRole("heading", { name: tool.name, exact: true })).toBeVisible();
    await expect(page.getByText(tool.what)).toBeVisible();
    if (tool.status === "coming") {
      await expect(page.getByText(tool.arrives ?? "")).toBeVisible();
      await expect(page.getByRole("link", { name: /^open /i })).toHaveCount(0);
    } else {
      const launch = page.getByRole("link", { name: /^open /i });
      await expect(launch).toBeVisible();
      const href = await launch.getAttribute("href");
      expect(href, `${tool.id} launcher`).toBeTruthy();
      const dest = await page.request.get(href ?? "");
      expect(dest.ok(), `${tool.id} launcher ${href}`).toBeTruthy();
    }
    await expect(page.getByRole("link", { name: /^learn more$/i })).toBeVisible();
  }
  await snap(page, dir, info, "tool-video");

  for (const feature of FEATURES) {
    const res = await page.goto(catalogPageHref(feature.id));
    expect(res?.ok(), `${feature.id} page`).toBeTruthy();
    await expect(page.getByRole("heading", { name: feature.name, exact: true })).toBeVisible();
    await expect(page.getByText(feature.what)).toBeVisible();
    await expect(page.getByText(feature.goodFor)).toBeVisible();
    if (feature.status === "coming") {
      await expect(page.getByText(feature.arrives ?? "")).toBeVisible();
      await expect(page.getByRole("link", { name: /^open /i })).toHaveCount(0);
    } else {
      await expect(page.getByRole("link", { name: /^open /i }).first()).toBeVisible();
    }
    await expect(page.getByRole("link", { name: /^learn more$/i })).toBeVisible();
  }
  await snap(page, dir, info, "feature-cameras");

  await page.goto("/tools/cameras");
  await expect(page).toHaveURL(/\/features\/cameras/);
  await page.goto("/tools/still");
  await expect(page).toHaveURL(/\/tools\/image/);
});

test("catalog details keep their examples and links in the shared canvas", async ({ page }, info) => {
  await page.goto("/tools/video");
  await expect(page.locator(".catalog-detail .kit-canvas-header")).toHaveCount(1);
  await expect(page.locator(".catalog-detail .tab-chevron, .catalog-detail .page-fit")).toHaveCount(0);
  await page.getByRole("tab", { name: "Examples", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Examples", exact: true })).toBeVisible();
  await expect.poll(async () => page.locator(".catalog-detail img").first().evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  await snap(page, dir, info, "catalog-examples");
  await page.getByRole("tab", { name: "Features", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Features inside", exact: true })).toBeVisible();
  await page.goto("/features/cameras");
  await page.getByRole("tab", { name: "Use", exact: true }).click();
  await expect(page.getByRole("heading", { name: "How to use it", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: /^open in/i }).first()).toBeVisible();
});
