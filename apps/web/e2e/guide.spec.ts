import { expect, test } from "./test";
import { pickSelect, shotDir, snap } from "./shot";

const dir = shotDir("guide");

test.beforeEach(async ({ page }) => {
  await page.request.put("/api/settings", {
    data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 },
  });
});

test("guide lists topics and opens a section", async ({ page }, info) => {
  await page.goto("/guide");
  await expect(page.getByRole("heading", { name: "Getting started", level: 1 })).toBeVisible();
  if (info.project.name === "mobile") {
    await expect(page.getByRole("combobox", { name: "Guide topics" })).toContainText("Getting started");
    await pickSelect(page, /^guide topics$/i, /^create$/i);
  } else {
    const topics = page.getByRole("navigation", { name: "Guide", exact: true });
    await expect(topics.getByRole("link", { name: "Getting started", exact: true })).toBeVisible();
    await topics.getByRole("link", { name: "Create", exact: true }).click();
  }
  await expect(page).toHaveURL(/\/guide\/generate/);
  await expect(page.getByRole("heading", { name: /^prompt and output$/i })).toBeVisible();
  await expect(page.locator(".btn-primary")).toHaveCount(0);
  await expect(page.locator(".guide-workspace .kit-canvas-header")).toHaveCount(1);
  await expect(page.locator(".guide-workspace [data-pane-toggle], .guide-workspace .page-fit, .guide-collapsed")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Guide canvas" })).toBeVisible();
  await snap(page, dir, info, "guide-generate");
});

test("guide search finds a body match", async ({ page }) => {
  await page.goto("/guide");
  await page.getByLabel(/^find$/i).fill("still");
  await expect(page.getByRole("status").filter({ hasText: /^\d+ match/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: /^what a still is$/i })).toBeVisible();
});

test("guide hash opens the shot section", async ({ page }) => {
  await page.goto("/guide/generate#shot");
  const section = page.getByRole("heading", { name: /^prompt and output$/i });
  await expect(section).toBeInViewport();
  await expect(page.getByRole("searchbox", { name: "Find", exact: true })).toBeInViewport();
});

test("guide retains the old bucket section link", async ({ page }) => {
  await page.goto("/guide#bucket");
  await expect(page).toHaveURL(/\/guide\/r2#bucket$/);
  await expect(page.getByRole("heading", { name: "Create a bucket and key" })).toBeInViewport();
});

test("the guide shows where you are, and its text and links lead on", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The list beside the text shows on a wide screen.");
  await page.goto("/guide/generate");
  await expect(page.getByRole("navigation", { name: "Guide", exact: true }).getByText("Tools", { exact: true })).toBeVisible();
  const list = page.getByRole("navigation", { name: "On this page" });
  await expect(list.getByRole("link", { name: "Prompt and output", exact: true })).toHaveAttribute("aria-current", "location");
  await list.getByRole("link", { name: "What a still is", exact: true }).click();
  await expect(page.getByRole("heading", { name: "What a still is", exact: true })).toBeInViewport();
  await expect(list.getByRole("link", { name: "What a still is", exact: true })).toHaveAttribute("aria-current", "location");
  await expect(list.getByRole("link", { name: "Prompt and output", exact: true })).not.toHaveAttribute("aria-current", "location");
  // The topic after this one is one click away.
  await page.getByRole("navigation", { name: "More topics" }).getByRole("link", { name: /Camera moves/ }).click();
  await expect(page).toHaveURL(/\/guide\/cameras$/);
  await expect(page.getByRole("heading", { name: "Camera moves", level: 1 })).toBeVisible();
  // "Name: what it is" lines are a list, and a named Settings page is a link.
  await expect(page.locator(".guide-terms dt").first()).toHaveText("Static");
  await page.goto("/guide/models");
  await page.getByRole("link", { name: "Settings, Advanced", exact: true }).first().click();
  await expect(page).toHaveURL(/\/settings\/advanced$/);
});

test("guide search has a clear action when nothing matches", async ({ page }, info) => {
  await page.goto("/guide");
  const find = page.getByRole("searchbox", { name: "Find", exact: true });
  await find.fill("riff-no-guide-match");
  await expect(page.getByText("Nothing matches.", { exact: true })).toBeVisible();
  await snap(page, dir, info, "guide-no-match");
  await page.getByRole("button", { name: "Clear search", exact: true }).click();
  await expect(find).toHaveValue("");
  await expect(find).toBeFocused();
  await expect(page.getByRole("heading", { name: "Getting started", level: 1 })).toBeVisible();
});

test("guide planner explains the short", async ({ page }, info) => {
  await page.goto("/guide/planner");
  await expect(page.getByRole("heading", { name: /^script$/i })).toBeVisible();
  await expect(page.getByText(/the card menu has Duplicate, Move, Remove.*Add shot starts an unpaid manual plan/i)).toBeVisible();
  await snap(page, dir, info, "guide-planner");
});

test("guide editor explains trim and mark-up", async ({ page }, info) => {
  await page.goto("/guide/editor");
  await expect(page.getByRole("heading", { name: /^trim$/i })).toBeVisible();
  await expect(page.getByText(/save trimmed clip to assets/i).first()).toBeVisible();
  await expect(page.getByRole("heading", { name: /^mark-up$/i })).toBeVisible();
  await expect(page.getByRole("link", { name: /^open editor page$/i }).first()).toBeVisible();
  await snap(page, dir, info, "guide-editor");
});

test("guide history explains takes and costs", async ({ page }, info) => {
  await page.goto("/guide/usage");
  await expect(page.getByRole("heading", { name: /^your takes$/i })).toBeVisible();
  await expect(page.getByText(/no takes yet/i).first()).toBeVisible();
  await expect(page.getByRole("link", { name: /^open history$/i }).first()).toBeVisible();
  await snap(page, dir, info, "guide-history");
});

test("guide has no topic of planned work, and Recast has its own", async ({ page }) => {
  const gone = await page.goto("/guide/soon");
  expect(gone?.status()).toBe(404);
  await page.goto("/guide/recast");
  await expect(page.getByRole("heading", { name: /^source and draft$/i })).toBeVisible();
});

test("guide explains how a model is picked and what it can take", async ({ page }, info) => {
  await page.goto("/guide/models");
  for (const name of ["One model for each job", "What a model can take", "Limits follow the model", "Swaps that always apply", "Choose models for me", "Change the routing rules"]) {
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  }
  await expect(page.getByRole("link", { name: "Open Advanced", exact: true }).first()).toHaveAttribute("href", "/settings/advanced");
  await snap(page, dir, info, "guide-models");
});

test("every guide picture loads", async ({ page }) => {
  await page.goto("/guide");
  // Read from the page itself: the topic list is a menu on a phone, and its links are still in the document.
  const topics = await page.locator(".guide-topics a").evaluateAll((links) => links.map((link) => link.getAttribute("href")!));
  let seen = 0;
  for (const href of topics) {
    await page.goto(href);
    const pictures = page.locator("img.guide-figure");
    for (let i = 0; i < await pictures.count(); i++) {
      const picture = pictures.nth(i);
      await picture.scrollIntoViewIfNeeded();
      await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0), { message: `${href} picture ${i + 1}` }).toBe(true);
      await expect(picture).toHaveAttribute("alt", /\S/);
      seen++;
    }
  }
  expect(seen).toBeGreaterThan(10);
});

test("guide styles explains packs", async ({ page }, info) => {
  await page.goto("/guide/styles");
  await expect(page.getByRole("heading", { name: /^what a pack does$/i })).toBeVisible();
  await expect(page.getByText(/make previews uses the image-role key/i)).toBeVisible();
  await expect(page.getByText("Style is not on this screen.")).toHaveCount(0);
  await snap(page, dir, info, "guide-styles");
});
