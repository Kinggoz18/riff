import { test, expect } from "./test";
import { shotDir, snap } from "./shot";

const dir = shotDir("smoke");

test("unknown route shows the 404 screen", async ({ page }, info) => {
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" } } });
  const response = await page.goto("/does-not-exist");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: /that page is not here/i })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await snap(page, dir, info, "not-found");
  await page.getByRole("link", { name: "Go home", exact: true }).click();
  await expect(page.getByRole("heading", { name: "What are we making?", exact: true })).toBeVisible();
  if (info.project.name === "mobile") {
    await page.getByRole("button", { name: /^menu$/i }).click();
    await expect(page.getByRole("dialog", { name: /^menu$/i }).getByRole("link", { name: /^create$/i })).toBeVisible();
  } else {
    await expect(page.getByRole("navigation", { name: /^app$/i }).getByRole("link", { name: /^create$/i })).toBeVisible();
  }
});
