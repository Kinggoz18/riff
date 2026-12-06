import { expect, test } from "./test";
import { seedCreateDraft } from "./create-fixture";
import { closeCreateInspector, confirmCreate, createReview, createTakeMenu, shotDir, snap } from "./shot";

const dir = shotDir("paid-flow");

test("local storage shows Create with the fake provider", async ({ page }, info) => {
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, replicateKey: "", falKey: "" } });
  await page.goto("/generate");
  await expect(page.getByRole("heading", { name: "Create", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Let it rip", exact: true })).toBeDisabled();
  await snap(page, dir, info, "empty");
});

test("the draft can be approved in Review and its inputs can be edited from the menu", async ({ page }, info) => {
  test.setTimeout(90_000);
  await seedCreateDraft(page);
  await page.goto("/generate");
  await expect(page.locator(".create-take-stage video")).toBeVisible();
  const review = await createReview(page);
  await expect(review.getByRole("button", { name: "Make it HD" })).toHaveCount(0);
  await review.getByRole("button", { name: "Use this take", exact: true }).click();
  await expect(review.getByRole("button", { name: "Make it HD", exact: true })).toBeEnabled();
  await snap(page, dir, info, "approved");
  await expect((await createTakeMenu(page)).getByRole("button", { name: "Edit inputs", exact: true })).toBeEnabled();
});

test("the HD confirmation prices both finish choices", async ({ page }) => {
  test.setTimeout(90_000);
  const draft = await seedCreateDraft(page);
  expect((await page.request.post(`/api/jobs/${draft.id}`, { data: { action: "use-take" } })).ok()).toBe(true);
  await page.goto("/generate");
  await (await createReview(page)).getByRole("button", { name: "Make it HD", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Confirm generation" });
  await expect(dialog.locator("[data-price-line]")).toBeVisible();
  await dialog.getByRole("radio", { name: "Finish this take", exact: true }).click();
  await expect(dialog.locator("[data-price-line]")).toBeVisible();
  await expect(dialog.getByText(/price unavailable/i)).toHaveCount(0);
});

test("HD is refused when the draft hash changes", async ({ page }) => {
  test.setTimeout(90_000);
  const draft = await seedCreateDraft(page);
  expect((await page.request.post(`/api/jobs/${draft.id}`, { data: { action: "use-take" } })).ok()).toBe(true);
  await page.route("**/api/jobs", route => {
    const body = route.request().postDataJSON();
    return body?.draftJobId === draft.id ? route.continue({ postData: JSON.stringify({ ...body, draftSha256: "0".repeat(64) }) }) : route.continue();
  });
  await page.goto("/generate");
  await (await createReview(page)).getByRole("button", { name: "Make it HD", exact: true }).click();
  await confirmCreate(page);
  await closeCreateInspector(page);
  await expect(page.getByRole("alert").filter({ hasText: /this draft changed/i })).toBeVisible();
  await expect(page.locator("[data-take]")).toHaveCount(1);
});

test("editing a take starts another job after Let it rip", async ({ page }) => {
  test.setTimeout(90_000);
  const draft = await seedCreateDraft(page);
  await page.goto("/generate");
  await expect(page.locator("[data-take]")).toHaveCount(1);
  await (await createTakeMenu(page)).getByRole("button", { name: "Edit inputs", exact: true }).click();
  const prompt = page.getByLabel("Prompt", { exact: true });
  await expect(prompt).toHaveValue(draft.prompt);
  await prompt.fill(`${draft.prompt} A leaf falls into the water.`);
  await expect(page.locator("[data-take]")).toHaveCount(1);
  await page.getByRole("button", { name: "Let it rip", exact: true }).click();
  await expect(page.locator("[data-take]")).toHaveCount(2);
});
