import { expect, test, type Page } from "./test";
import { shotDir, snap } from "./shot";

const dir = shotDir("stages");

const ROUTES = [
  "/",
  "/generate",
  "/generate?section=review",
  "/planner",
  "/planner?view=watch",
  "/editor",
  "/recast",
  "/library",
  "/usage",
  "/settings/models",
  "/guide/quality",
];

async function onboard(page: Page) {
  await page.request.put("/api/settings", {
    data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 },
  });
}

test("no pipeline stage id appears in the rendered DOM", async ({ page }) => {
  test.setTimeout(120_000);
  await onboard(page);
  for (const path of ROUTES) {
    await page.goto(path);
    await expect(page.getByRole("heading").first()).toBeVisible();
    await page.waitForFunction(() => document.querySelectorAll("main .skeleton").length === 0);
    const html = await page.locator("body").innerHTML();
    const text = await page.locator("body").innerText();
    expect(html, `${path} data-stage`).not.toMatch(/data-stage=/i);
    expect(text, `${path} intake`).not.toMatch(/\bintake\b/i);
    expect(text, `${path} mask-check`).not.toMatch(/\bmask-check\b/i);
    expect(text, `${path} composite`).not.toMatch(/\bcomposite\b/i);
    expect(text, `${path} chain line`).not.toMatch(/starts after shot/i);
  }
});

test("outcome screens hide pipeline stages", async ({ page }, info) => {
  await onboard(page);
  for (const path of ["/generate?section=review", "/planner?view=watch", "/editor", "/library", "/settings/models"]) {
    await page.goto(path);
    await expect(page.getByRole("heading").first()).toBeVisible();
    await page.waitForFunction(() => document.querySelectorAll("main .skeleton").length === 0);
    await snap(page, dir, info, path.replace(/^\//, "").replace(/[/?=&]/g, "-") || "root");
  }
});
