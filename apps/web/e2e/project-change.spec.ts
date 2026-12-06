import { expect, test, type Page } from "./test";
import { closeCreateInspector } from "./shot";

type Listed = { items: Array<{ id: string; title: string }> };

async function settings(page: Page) {
  await page.request.put("/api/settings", { data: {
    onboarded: true,
    storage: { kind: "local", localDir: "files" },
    replicateKey: "fake-token",
    falKey: "fake-token",
    autoTagNewItems: false,
    modelRoles: { videoPreview: "replicate:kwaivgi/kling-v4.0", videoFinal: "replicate:kwaivgi/kling-v3-omni-video" },
  } });
}

async function newProject(page: Page): Promise<{ id: string; title: string }> {
  const made = await page.request.post("/api/planner", { data: { action: "create-project" } });
  expect(made.ok(), await made.text()).toBe(true);
  return made.json();
}

/** A finished fake-provider take saved in `projectId`, from a different tab session than the page will use. */
async function takeIn(page: Page, projectId: string, words: string) {
  const started = await page.request.post("/api/jobs", { data: { prompt: words, groupId: `elsewhere-${Date.now()}`, projectId, memoryProjectId: projectId, output: "video", durationSec: 4, aspectRatio: "16:9" } });
  expect(started.ok(), await started.text()).toBe(true);
  const { id } = await started.json() as { id: string };
  await expect.poll(async () => (await (await page.request.get(`/api/jobs/${id}`)).json()).status, { timeout: 60_000 }).toBe("succeeded");
  return id;
}

async function openProjects(page: Page) {
  await page.getByRole("banner").getByRole("button", { name: /^Project / }).click();
  const menu = page.getByRole("dialog", { name: "Projects", exact: true });
  await expect(menu.getByText(/Loading…/)).toBeHidden({ timeout: 10_000 });
  return menu;
}

test("Create shows the project's takes and starts a clean draft on a new project, without a reload", async ({ page }) => {
  test.setTimeout(150_000);
  await settings(page);
  const first = await newProject(page);
  await takeIn(page, first.id, `A paper boat crosses a quiet pool. ${Date.now()}`);
  await page.addInitScript(id => { if (!sessionStorage.getItem("riff.project")) sessionStorage.setItem("riff.project", id); }, first.id);
  await page.goto("/generate");
  await closeCreateInspector(page);
  await expect(page.locator("[data-take]")).toHaveCount(1, { timeout: 15_000 });
  const prompt = page.getByLabel(/^prompt$/i);
  await prompt.fill("A lighthouse keeper climbs the stairs.");
  await page.evaluate(() => { (window as unknown as { stayed: boolean }).stayed = true; });

  const menu = await openProjects(page);
  await menu.getByRole("button", { name: /^New project$/ }).click();
  await expect(menu).toBeHidden();
  await expect(page.getByRole("banner").getByRole("button", { name: /^Project Untitled \d+$/ })).toBeVisible();
  await expect(prompt).toHaveValue("");
  await expect(page.locator("[data-take]")).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { stayed?: boolean }).stayed)).toBe(true);

  const back = await openProjects(page);
  await back.getByRole("option", { name: new RegExp(`^${first.title}`) }).click();
  await expect(back).toBeHidden();
  await expect(page.locator("[data-take]")).toHaveCount(1, { timeout: 15_000 });
  expect(await page.evaluate(() => (window as unknown as { stayed?: boolean }).stayed)).toBe(true);
});

test("picking the project already shown only closes the list", async ({ page }) => {
  await settings(page);
  await page.goto("/generate");
  await closeCreateInspector(page);
  const prompt = page.getByLabel(/^prompt$/i);
  await prompt.fill("Keep these words.");
  const menu = await openProjects(page);
  await menu.getByRole("option", { selected: true }).click();
  await expect(menu).toBeHidden();
  await expect(prompt).toHaveValue("Keep these words.");
});

test("a Planner link opens the project it names", async ({ page }) => {
  await settings(page);
  const named = await newProject(page);
  await newProject(page);
  await page.goto(`/planner?project=${encodeURIComponent(named.id)}`);
  await expect(page.getByRole("banner").getByRole("button", { name: `Project ${named.title}`, exact: true })).toBeVisible({ timeout: 15_000 });
  expect(await page.evaluate(() => sessionStorage.getItem("riff.project"))).toBe(named.id);
});

test("the Projects list opens under its button", async ({ page }) => {
  await settings(page);
  await page.goto("/planner");
  const trigger = page.getByRole("banner").getByRole("button", { name: /^Project / });
  const menu = await openProjects(page);
  const button = (await trigger.boundingBox())!;
  const panel = (await menu.boundingBox())!;
  const width = page.viewportSize()!.width;
  expect(panel.y).toBeGreaterThanOrEqual(button.y + button.height);
  expect(panel.y).toBeLessThan(button.y + button.height + 24);
  expect(panel.x).toBeLessThanOrEqual(button.x + 1);
  expect(panel.x).toBeGreaterThanOrEqual(0);
  expect(panel.x + panel.width).toBeLessThanOrEqual(width);
});

test("deleting a project moves to the next one, and deleting the last leaves a new empty one", async ({ page }) => {
  await settings(page);
  const kept = await newProject(page);
  const doomed = await newProject(page);
  await page.addInitScript(id => { if (!sessionStorage.getItem("riff.project")) sessionStorage.setItem("riff.project", id); }, doomed.id);
  await page.goto("/planner");
  const menu = await openProjects(page);
  await menu.getByRole("button", { name: "Delete", exact: true }).click();
  const confirm = page.getByRole("dialog", { name: "Delete project?", exact: true });
  await expect(confirm.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
  await confirm.getByRole("button", { name: "Delete project", exact: true }).click();
  await expect(confirm).toBeHidden();
  await expect(menu).toBeHidden();
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem("riff.project"))).not.toBe(doomed.id);
  const listed = await (await page.request.get("/api/projects")).json() as Listed;
  expect(listed.items.some(row => row.id === doomed.id)).toBe(false);
  expect(listed.items.some(row => row.id === kept.id)).toBe(true);

  for (const row of listed.items) await page.request.post("/api/planner", { data: { action: "delete-project", projectId: row.id } });
  const after = await (await page.request.get("/api/projects")).json() as Listed;
  expect(after.items).toHaveLength(1);
  expect(after.items[0]!.title).toMatch(/^Untitled \d+$/);
});
