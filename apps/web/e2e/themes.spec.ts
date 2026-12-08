import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "./test";

const ROUTES = ["/", "/settings/extensions", "/settings/extensions?section=themes", "/settings/extensions?section=tools", "/settings/extensions?section=connect", "/settings/models", "/library", "/usage", "/guide/connect", "/editor", "/planner"];

test("Riff Light applies at once, is kept, reads well on the main pages, and Riff Dark comes back", async ({ page }) => {
  test.setTimeout(120_000);
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 } });
  try {
    await page.goto("/settings/extensions?section=themes");
    // Riff follows the device until a theme is picked: no theme is on, and Themes says so.
    await expect(page.locator("[data-themes-system]")).toBeVisible();
    await expect(page.locator("[data-theme-option=riff-dark]")).toHaveAttribute("aria-checked", "false");
    const dark = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    await page.locator("[data-theme-option=riff-light]").click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "riff-light");
    const light = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(light).not.toBe(dark);
    expect(light).toBe("rgb(244, 244, 247)");
    // Kept across a reload, and the server renders it (no flash back to dark).
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "riff-light");
    for (const route of ROUTES) {
      await page.goto(route);
      await page.waitForLoadState("networkidle").catch(() => undefined);
      const results = await new AxeBuilder({ page }).withRules(["color-contrast"]).analyze();
      expect(results.violations, `${route}: ${JSON.stringify(results.violations.map((v) => v.nodes.map((n) => n.html.slice(0, 80))), null, 1)}`).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${route} overflows`).toBe(true);
    }
  } finally {
    await page.request.put("/api/appearance", { data: { appearance: "system" } });
  }
  await page.goto("/settings/extensions?section=themes");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "system");
});

test("a theme extension adds a theme, and one that is hard to read is refused with the pair that fails", async ({ page }) => {
  const dir = join(process.env.RIFF_DATA_DIR!, "extensions", "paper");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "riff-extension.json"), JSON.stringify({
    id: "paper", name: "Paper", version: "1.0.0", kind: "theme",
    contributes: { themes: [
      { id: "paper", label: "Paper", scheme: "light", tokens: { "--bg": "#FAF7F0", "--surface": "#FFFDF8" } },
      { id: "murky", label: "Murky", scheme: "dark", tokens: { "--text": "#222222" } },
    ] },
  }));
  try {
    await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 } });
    await page.goto("/settings/extensions?section=themes");
    await expect(page.locator("[data-theme-option=paper]")).toContainText("Paper");
    await expect(page.locator("[data-theme-option=murky]")).toHaveCount(0);
    await expect(page.locator("[data-themes]")).toContainText("Theme murky is hard to read: text on the background");
    await page.locator("[data-theme-option=paper]").click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "paper");
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe("rgb(250, 247, 240)");
    // Removing the extension puts the default back.
    rmSync(dir, { recursive: true, force: true });
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "riff-dark");
  } finally {
    rmSync(dir, { recursive: true, force: true });
    await page.request.put("/api/appearance", { data: { appearance: "system" } });
  }
});
