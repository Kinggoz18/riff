import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEPLOYMENT_NAME, expect, test, type Page } from "./test";

const LIGHT_BG = "rgb(244, 244, 247)";
const DARK_BG = "rgb(10, 10, 12)";
const background = (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
const look = (page: Page, name: string) => page.getByRole("radiogroup", { name: "Appearance" }).getByRole("radio", { name: new RegExp(`^${name}`) });

test.beforeEach(async ({ page }) => {
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 } });
  await page.request.put("/api/appearance", { data: { appearance: "dark" } });
});
test.afterEach(async ({ page }) => {
  await page.request.put("/api/appearance", { data: { appearance: "dark" } });
});

test("Light applies at once, is drawn by the server on the next visit, and survives a reload", async ({ page }) => {
  await page.goto("/settings/appearance");
  await expect(look(page, "Dark")).toBeChecked();
  expect(await background(page)).toBe(DARK_BG);
  await look(page, "Light").check();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "riff-light");
  expect(await background(page)).toBe(LIGHT_BG);
  // The wordmark turns dark ink with it.
  await expect(page.locator(".topbar-logo.wordmark-ink")).toBeVisible();
  await expect(page.locator(".topbar-logo.wordmark-silver")).toBeHidden();
  // No flash: the page's own HTML already carries Light's colours in the head, before any script runs.
  const html = await (await page.request.get("/settings/appearance")).text();
  expect(html).toMatch(/<style id="riff-theme">[^<]*--bg:#F4F4F7;/);
  await page.reload();
  await expect(look(page, "Light")).toBeChecked();
  expect(await background(page)).toBe(LIGHT_BG);
  await look(page, "Dark").check();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "riff-dark");
  expect(await background(page)).toBe(DARK_BG);
  await expect(page.locator(".topbar-logo.wordmark-silver")).toBeVisible();
});

test("System follows the device, and switches when the device does, with no reload", async ({ page }) => {
  await page.request.put("/api/appearance", { data: { appearance: "system" } });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "system");
  expect(await background(page)).toBe(DARK_BG);
  await page.emulateMedia({ colorScheme: "light" });
  await expect.poll(() => background(page)).toBe(LIGHT_BG);
  await expect(page.locator(".topbar-logo.wordmark-ink")).toBeVisible();
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe("light");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect.poll(() => background(page)).toBe(DARK_BG);
});

test("the search palette finds Appearance from the words people use", async ({ page }) => {
  await page.goto("/");
  for (const words of ["dark", "light mode", "appearance"]) {
    await page.keyboard.press("ControlOrMeta+k");
    const palette = page.getByRole("dialog");
    await palette.getByRole("combobox", { name: "Search" }).fill(words);
    await expect(palette.getByRole("option", { name: /Appearance/ })).toBeVisible();
    await page.keyboard.press("Escape");
  }
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("dialog").getByRole("combobox", { name: "Search" }).fill("dark");
  await page.getByRole("dialog").getByRole("option", { name: /Appearance/ }).click();
  await expect(page).toHaveURL(/\/settings\/appearance$/);
});

test("Appearance and Themes are one choice, so they never disagree", async ({ page }) => {
  test.skip(DEPLOYMENT_NAME === "online", "Theme extensions are a feature of the free app.");
  const dir = join(process.env.RIFF_DATA_DIR!, "extensions", "paper");
  try {
    await page.goto("/settings/extensions?section=themes");
    await expect(page.locator("[data-theme-option=riff-dark]")).toHaveAttribute("aria-checked", "true");
    await page.locator("[data-theme-option=riff-light]").click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "riff-light");
    await page.goto("/settings/appearance");
    await expect(look(page, "Light")).toBeChecked();
    await look(page, "System").check();
    await page.goto("/settings/extensions?section=themes");
    await expect(page.locator("[data-themes-system]")).toBeVisible();
    await expect(page.locator("[data-theme-option=riff-light]")).toHaveAttribute("aria-checked", "false");
    // A theme of the person's own: none of the three is on, and Appearance names it.
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "riff-extension.json"), JSON.stringify({ id: "paper", name: "Paper", version: "1.0.0", kind: "theme", contributes: { themes: [{ id: "paper", label: "Paper", scheme: "light", tokens: { "--bg": "#FAF7F0" } }] } }));
    await page.reload();
    await page.locator("[data-theme-option=paper]").click();
    await page.goto("/settings/appearance");
    await expect(page.locator("[data-appearance-custom]")).toContainText("Your theme Paper is on.");
    for (const name of ["System", "Light", "Dark"]) await expect(look(page, name)).not.toBeChecked();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
