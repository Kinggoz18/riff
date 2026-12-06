import { expect, test } from "./test";

// The demo's first run as the README describes it, with nothing mocked: the fake provider answers the key test, so every
// pinned model has to pass its own role check, at every quality, before Done can be pressed.
const ROLES = ["planner", "image", "imageEdit", "videoPreview", "videoFinal", "qaVision", "describe", "depth", "segment", "stemSplit", "upscale", "videoEdit", "sfx", "speech", "lipSync", "music"];

test.beforeEach(async ({ page }) => {
  // A data folder that has never been set up: no keys, no model picks, not onboarded.
  const saved = await page.request.put("/api/settings", {
    data: { onboarded: false, replicateKey: "", falKey: "", storage: { kind: "local", localDir: "files" }, modelRoles: Object.fromEntries(ROLES.map((role) => [role, ""])) },
  });
  expect(saved.ok()).toBe(true);
});

test("the demo's first run reaches Home with fake-token keys, at every quality", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto("/onboarding?step=key");
  await page.getByLabel(/^api key$/i).fill("fake-token");
  await page.getByText("Optional Fal key").click();
  await page.getByLabel(/^fal key$/i).fill("fake-token");
  await page.getByRole("button", { name: /^test key$/i }).click();
  await expect(page.getByText(/Connected\. \d+ models ready\./).first()).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: /next: storage/i }).click();
  await page.getByRole("button", { name: /next: quality/i }).click();

  const done = page.getByRole("button", { name: /^done$/i });
  const quality = page.getByRole("combobox", { name: /^quality$/i });
  await expect(done).toBeEnabled({ timeout: 30_000 });
  for (const level of ["Low", "High", "Medium"]) {
    await quality.click();
    await page.getByRole("option", { name: level, exact: true }).click();
    await expect(quality).toContainText(level);
    await expect(page.getByText(/could not be checked for this role/)).toHaveCount(0);
    await expect(done).toBeEnabled();
  }

  await done.click();
  await expect(page.getByRole("heading", { name: /^what are we making\?$/i })).toBeVisible();
  await expect(page).not.toHaveURL(/onboarding/);
});
