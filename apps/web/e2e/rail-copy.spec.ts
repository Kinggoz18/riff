import { expect, test, type Page } from "./test";
import { wipeUsageEntries } from "./wipe-usage";

const RAIL = ["/", "/generate", "/editor", "/planner", "/recast", "/library", "/usage", "/settings/keys", "/guide"];

async function onboard(page: Page) {
  await page.request.put("/api/settings", {
    data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 },
  });
}

test("rail routes hide dollar, est, price, and estimate", async ({ page }) => {
  test.setTimeout(120_000);
  await onboard(page);
  wipeUsageEntries();
  for (const path of RAIL) {
    await page.goto(path);
    await expect(page.getByRole("heading").first()).toBeVisible();
    await page.waitForFunction(() => document.querySelectorAll("main .skeleton").length === 0);
    if (path === "/usage") {
      await page.getByRole("banner").getByRole("button", { name: /^Activity/ }).click();
      await expect(page.getByRole("dialog", { name: "Activity", exact: true }).locator("[data-activity-spent]")).toContainText("This week");
    }
    const leftover = await page.evaluate(() => {
      const clone = document.body.cloneNode(true) as HTMLElement;
      clone.querySelectorAll("script, noscript, template, [data-price-line], [data-price-amount], [data-spent]").forEach((node) => node.remove());
      return clone.innerText;
    });
    expect(leftover, `${path} $`).not.toMatch(/\$/);
    expect(leftover, `${path} est.`).not.toMatch(/\best\./i);
    expect(leftover, `${path} About`).not.toMatch(/\bAbout\b/);
    expect(leftover, `${path} up to`).not.toMatch(/\bup to\b/i);
    expect(leftover, `${path} No price listed`).not.toMatch(/No price listed/);
  }
});
