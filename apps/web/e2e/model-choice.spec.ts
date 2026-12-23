import { seedEditorMedia } from "./editor-fixture";
import { expect, test, type Page } from "./test";
import { closeInspector, openShotSection, pickSelectValue, shotDir, snap } from "./shot";
import { PLANNER_ROLES, plannerSetup, plannerState } from "./planner-fixture";

const dir = shotDir("model-choice");
const KLING = "replicate:kwaivgi/kling-v4.5-preview", VEO = "replicate:google/veo-3.1";
const chip = (page: Page) => page.getByRole("button", { name: /^Quality and models, / });
const sheet = (page: Page) => page.getByRole("dialog", { name: "Quality and models", exact: true });
const dollars = async (page: Page, within: ReturnType<Page["locator"]>) => {
  await expect(within).toContainText(/\$\d/, { timeout: 30_000 });
  return Number(/\$([\d.]+)/.exec(await within.innerText())![1]);
};
/** Nothing sticks out of the page or the sheet sideways. */
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

test("a film's Quality and models are chosen beside Let it rip, change its price, and stay with it", async ({ page }, info) => {
  test.setTimeout(150_000);
  await plannerSetup(page);
  await page.goto("/planner");
  // Before there is a shot the choice is there too: the plan is made to the lengths that model takes.
  await expect(chip(page)).toBeVisible({ timeout: 60_000 });
  await expect(chip(page)).toContainText(/Wan 3/);
  await snap(page, dir, info, "planner-start", false);

  for (const prompt of ["Mara lifts the loaf from the oven.", "Mara puts the loaf on the board."]) {
    expect((await page.request.post("/api/planner", { data: { action: "add-shot", patch: { prompt } } })).ok()).toBe(true);
  }
  await page.goto("/planner?view=board");
  await closeInspector(page);
  await expect(chip(page)).toBeVisible();
  await fits(page);
  // The count of shots stays on one line beside or above the button, on a phone too.
  expect((await page.locator(".plan-dock-summary").boundingBox())!.height).toBeLessThan(30);
  await snap(page, dir, info, "planner-bar", false);
  const drafts = page.locator(".film-stat", { hasText: "Drafts" });
  const before = await dollars(page, drafts);

  await chip(page).click();
  await expect(sheet(page).getByRole("radiogroup", { name: "Quality" }).getByRole("radio")).toHaveCount(3);
  await snap(page, dir, info, "planner-sheet", false);
  await fits(page);
  await expect(sheet(page).getByRole("radio", { name: "Medium" })).toBeChecked();
  await sheet(page).getByRole("radio", { name: "High" }).check();
  await pickSelectValue(page, /^Clips$/, KLING);
  await expect(sheet(page).getByRole("combobox", { name: "Clips" })).toContainText("Kling 4.5");
  await expect.poll(async () => (await plannerState(page)).project.world.models?.clips).toEqual({ provider: "replicate", id: "kwaivgi/kling-v4.5-preview" });
  await snap(page, dir, info, "planner-high", false);
  await sheet(page).getByRole("button", { name: "Done", exact: true }).click();
  await expect(sheet(page)).toHaveCount(0);
  await expect(chip(page)).toContainText("Kling 4.5");
  // The price is the picked model's, and so is what the shots say they are sent to.
  await expect.poll(async () => dollars(page, drafts), { timeout: 30_000 }).not.toBe(before);
  await expect.poll(async () => (await plannerState(page)).shots.map((shot: { spec?: { route?: { model?: string } } }) => shot.spec?.route?.model)).toEqual([KLING, KLING]);

  // It is the film's own: Settings are as they were, and the choice is there after a reload.
  expect((await (await page.request.get("/api/settings")).json()).modelRoles.videoPreview).toBe(PLANNER_ROLES.videoPreview);
  await page.reload();
  await expect(chip(page)).toContainText("Kling 4.5", { timeout: 60_000 });

  // One shot can still have its own, and the sheet says so.
  const board = page.getByRole("list", { name: "Shot board", exact: true });
  await board.getByRole("button", { name: /^Shot 2:/ }).click();
  await openShotSection(page, "Length & join");
  await expect(page.locator("[data-shot-model]")).toContainText("Same as the film");
  const { shots } = await plannerState(page);
  expect((await page.request.post("/api/planner", { data: { action: "patch-shot", shotId: shots[1].id, patch: { spec: { ...shots[1].spec, model: { provider: "replicate", id: "google/veo-3.1" } } } } })).ok()).toBe(true);
  await page.reload();
  await closeInspector(page);
  await expect.poll(async () => (await plannerState(page)).shots.map((shot: { spec?: { route?: { model?: string } } }) => shot.spec?.route?.model), { timeout: 30_000 }).toEqual([KLING, VEO]);
  await chip(page).click();
  await expect(sheet(page).getByRole("status")).toHaveText("1 shot keeps its own model.");
  await snap(page, dir, info, "planner-own-shot", false);
});

test("each AI edit has its own Quality and Model above its price, and runs on the one picked", async ({ page }, info) => {
  test.setTimeout(180_000);
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, replicateKey: "fake-token", falKey: "fake-token", autoTagNewItems: false, modelRoles: { ...PLANNER_ROLES, videoEdit: "replicate:kwaivgi/kling-o1", lipSync: "replicate:sync/lipsync-2" } } });
  await seedEditorMedia(page, false, 2);
  await page.goto("/editor");
  await expect(page.locator(".timeline-block")).toHaveCount(2, { timeout: 60_000 });
  await page.getByRole("toolbar", { name: "Timeline tools" }).getByRole("button", { name: "Generative edits", exact: true }).click();
  const menu = page.getByRole("dialog", { name: "Generative edits" });
  const models = menu.locator("[data-quality-models]");
  await menu.getByRole("button", { name: /^Extend/ }).click();
  await expect(models.getByRole("combobox", { name: "Model" })).toContainText("Kling O1", { timeout: 30_000 });
  await expect(menu.locator("[data-price-line]").first()).toBeVisible();
  await snap(page, dir, info, "editor-extend", false);
  await fits(page);
  // The choice is made before the price is read: it sits above it.
  const [choice, price] = [(await models.boundingBox())!, (await menu.locator("[data-price-line]").first().boundingBox())!];
  expect(choice.y + choice.height).toBeLessThanOrEqual(price.y);

  const asked = page.waitForRequest(request => request.url().includes("/api/usage/estimate") && decodeURIComponent(request.url()).includes("gemini-omni-1.2-flash"));
  const described = page.waitForRequest(request => request.url().includes("/api/editor/edit-choices") && decodeURIComponent(request.url()).includes("gemini-omni-1.2-flash"));
  await models.getByRole("radio", { name: "Low" }).check();
  await expect(models.getByRole("combobox", { name: "Model" })).toContainText("Gemini Omni");
  await Promise.all([asked, described]);
  await snap(page, dir, info, "editor-extend-low", false);

  const started = page.waitForResponse(response => response.url().includes("/api/editor") && response.request().method() === "POST" && (response.request().postData() ?? "").includes("edit-start"));
  const go = menu.getByRole("button", { name: /^let it rip$/i });
  await expect(go).toBeEnabled();
  await go.click();
  const answer = await started;
  expect((JSON.parse(answer.request().postData() ?? "{}") as { edit: Record<string, unknown> }).edit).toMatchObject({ op: "extend", modelOverride: { provider: "replicate", id: "google/gemini-omni-1.2-flash" } });
  const { id } = await answer.json() as { id: string };
  await expect(page.locator(".timeline-block")).toHaveCount(3, { timeout: 90_000 });
  expect((await (await page.request.get(`/api/jobs/${id}`)).json()).payload).toMatchObject({ op: "extend", modelId: "google/gemini-omni-1.2-flash" });
  expect((await (await page.request.get("/api/settings")).json()).modelRoles.videoEdit).toBe("replicate:kwaivgi/kling-o1");
});
