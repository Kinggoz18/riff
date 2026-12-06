import { expect, test } from "./test";

test("Forget what Riff learned asks first, then clears the local list", async ({ page }) => {
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 } });
  await page.goto("/settings/advanced");
  const box = page.locator("[data-forget-learned]");
  await box.getByRole("button", { name: /^forget what riff learned$/i }).click();
  const confirm = box.getByRole("group", { name: /forget what riff learned/i });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: /^cancel$/i }).click();
  await expect(confirm).toBeHidden();
  await box.getByRole("button", { name: /^forget what riff learned$/i }).click();
  await box.getByRole("button", { name: /^forget$/i }).click();
  await expect(box.getByRole("status")).toContainText(/nothing to forget|forgot/i);
});
