import { expect, test } from "./test";
import { shotDir, snap } from "./shot";

const dir = shotDir("not-found");

test("a missing page offers one action back to Home", async ({ page }, info) => {
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" } } });
  const response = await page.goto("/does-not-exist");
  expect(response?.status()).toBe(404);
  const canvas = page.getByRole("region", { name: "Page not found", exact: true });
  await expect(canvas.getByRole("img", { name: "Riff", exact: true })).toBeVisible();
  await expect(canvas.getByRole("heading", { name: "That page is not here", exact: true })).toBeVisible();
  await expect(canvas.getByRole("link")).toHaveCount(1);
  await expect(page.locator(".kit-topbar, .kit-rail, [data-pane-toggle], [data-pane=project], [data-pane=inspector]")).toHaveCount(0);
  await expect(page.locator(".slash-layer-under")).toHaveCount(1);
  await expect(page.locator(".slash-layer-under")).toHaveCSS("pointer-events", "none");
  await snap(page, dir, info, "not-found");
  await canvas.getByRole("link", { name: "Go home", exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { name: "What are we making?", exact: true })).toBeVisible();
});
