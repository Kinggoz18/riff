import { expect, test, type Page } from "./test";
import { shotDir, snap } from "./shot";
import { seedHomeProjects } from "./home-fixture";

async function boxes(page: Page) {
  return page.locator("textarea").evaluateAll((els) => els.map((e) => (e as HTMLTextAreaElement).value).join("|"));
}

const dir = shotDir("home");

test.beforeEach(async ({ page }) => {
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 } });
});

test("a template opens Planner with its idea filled in", async ({ page }, info) => {
  await page.goto("/");
  await snap(page, dir, info, "empty");
  await page.locator("[data-home-context]").getByRole("button", { name: "Explainer" }).click();
  await expect(page).toHaveURL(/\/planner/);
  await expect.poll(() => boxes(page)).toMatch(/calm explainer/i);
});

test("a vertical template sets the plan options without spending", async ({ page }) => {
  const created = await page.request.post("/api/planner", { data: { action: "create-project" } });
  expect(created.ok()).toBe(true);
  const { id: projectId } = await created.json() as { id: string };
  const shot = await page.request.post("/api/planner", { data: { action: "add-shot", projectId } });
  expect(shot.ok()).toBe(true);
  await page.goto("/");
  await page.getByRole("button", { name: "UGC ad", exact: true }).click();
  await expect(page.getByRole("tab", { name: "Script" })).toHaveAttribute("aria-selected", "true");
  // The chip shows the plan's options. On phones it is hidden from the header (Plan options is the first item in Plan tools there),
  // so it is read where it is, not by its visible role.
  await expect(page.locator("[data-plan-options] .kit-plan-chip")).toContainText("9:16");
  await expect.poll(() => boxes(page)).toMatch(/5 shots/);
});

test("a pasted script offers to plan it, and the words travel with it", async ({ page }) => {
  await page.goto("/");
  const script = "SCENE 1. A boat leaves the harbour at dawn.\nSCENE 2. The boat meets a storm.\nSCENE 3. The boat reaches the far shore.";
  await page.getByRole("textbox", { name: /describe what you want to make/i }).fill(script);
  const line = page.locator("[data-home-context]");
  await expect(line).toContainText(/Reads like 3 shots/);
  await line.getByRole("button", { name: /plan it instead/i }).click();
  await expect(page).toHaveURL(/\/planner/);
  await expect.poll(() => boxes(page)).toMatch(/A boat leaves the harbour at dawn/);
});

test("the summary chip opens the output options and there is one primary action", async ({ page }, info) => {
  await page.goto("/");
  const chip = page.getByRole("button", { name: "Output options" });
  await expect(chip).toContainText("Auto");
  await chip.click();
  const dialog = page.getByRole("dialog", { name: /output options/i });
  await expect(dialog.getByRole("tab", { name: "Still" })).toBeVisible();
  await expect(dialog.getByRole("tab", { name: "Sequence" })).toBeVisible();
  await snap(page, dir, info, "options");
  await dialog.getByRole("button", { name: /^close/i }).click();
  await expect(page.locator(".btn-primary")).toHaveCount(1);
});

test("the composer has one surface and Recent opens real projects", async ({ page }, info) => {
  await page.request.put("/api/settings", { data: { replicateKey: "fake-token", falKey: "fake-token" } });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "What are we making?" })).toBeVisible();
  if (await page.locator(".home-recent .kit-card").count() === 0) await snap(page, dir, info, "empty-home");
  const { projectId } = await seedHomeProjects(page);
  await page.reload();
  const compose = page.getByRole("region", { name: "Compose" });
  const recent = page.getByRole("region", { name: "Recent projects" });
  await expect(compose.locator(".home-composer")).toHaveCount(1);
  await expect(compose.locator(".field-area, .panel .panel, .home-go-note")).toHaveCount(0);
  await expect(page.locator("[data-pane='project'], [data-pane='inspector'], .explore-recent, .recent-tag")).toHaveCount(0);
  await expect(recent.locator(".kit-card")).toHaveCount(3);
  await expect(recent.locator(".kit-status")).toHaveCount(3);
  const posters = recent.locator("img, video");
  await expect(posters).toHaveCount(2);
  await expect.poll(() => posters.evaluateAll(nodes => nodes.every(node => node instanceof HTMLImageElement ? node.naturalWidth > 0 : (node as HTMLVideoElement).readyState >= 2))).toBe(true);
  await expect(recent.locator(".home-project-initials")).toHaveCount(1);
  await snap(page, dir, info, "populated");
  await compose.getByRole("textbox").fill("SCENE 1. A boat leaves the harbour at dawn.\nSCENE 2. The boat reaches the far shore.");
  await expect(compose.getByRole("button", { name: "Let it rip" })).toBeEnabled();
  await expect(compose.locator("[data-price-line]")).toBeVisible();
  await expect(compose.locator("[data-home-context]")).toContainText("Reads like 2 shots");
  await snap(page, dir, info, "composer");
  await recent.getByRole("button", { name: "All projects" }).click();
  await expect(page.getByRole("dialog", { name: "Projects" })).toBeVisible();
  await page.keyboard.press("Escape");
  await recent.getByRole("button", { name: "Harbour light" }).click();
  await expect(page).toHaveURL(new RegExp(`/planner\\?project=${projectId}`));
});

test("sequence opens Script with the original brief", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Output options" }).click();
  const options = page.getByRole("dialog", { name: "Output options" });
  await options.getByRole("tab", { name: "Sequence" }).click();
  await options.getByRole("button", { name: "Close" }).click();
  await page.getByRole("textbox", { name: /describe what you want to make/i }).fill("A paper boat crosses a quiet pool.");
  await page.getByRole("button", { name: "Let it rip" }).click();
  await expect(page.getByRole("tab", { name: "Script" })).toHaveAttribute("aria-selected", "true");
  await expect.poll(() => boxes(page)).toMatch(/A paper boat crosses a quiet pool/);
});

for (const output of ["video", "still"] as const) {
  test(`Home starts a ${output} take in the current project through Create`, async ({ page }) => {
    await page.request.put("/api/settings", { data: { replicateKey: "fake-token", falKey: "fake-token", autoTagNewItems: false } });
    const made = await page.request.post("/api/planner", { data: { action: "create-project" } });
    expect(made.ok()).toBe(true);
    const { id } = await made.json() as { id: string };
    await page.addInitScript(projectId => sessionStorage.setItem("riff.project", projectId), id);
    await page.goto("/");
    if (output === "still") {
      await page.getByRole("button", { name: "Output options" }).click();
      const options = page.getByRole("dialog", { name: "Output options" });
      await options.getByRole("tab", { name: "Still" }).click();
      await options.getByRole("button", { name: "Close" }).click();
    }
    const prompt = `A close-up of rain on a paper boat, ${output}.`;
    await page.getByRole("textbox", { name: /describe what you want to make/i }).fill(prompt);
    const start = page.waitForResponse(response => new URL(response.url()).pathname === "/api/jobs" && response.request().method() === "POST", { timeout: 20_000 });
    await page.getByRole("button", { name: "Let it rip" }).click();
    const response = await start;
    expect(response.ok(), await response.text()).toBe(true);
    expect(response.request().postDataJSON()).toMatchObject({ projectId: id, prompt });
    expect(await response.json()).toMatchObject({ kind: output === "still" ? "image" : "video" });
    await expect(page).toHaveURL(new RegExp(`/generate\\?output=${output}`));
  });
}

test("Recent shows a recoverable loading and error state", async ({ page }, info) => {
  const made = await page.request.post("/api/planner", { data: { action: "create-project" } });
  expect(made.ok()).toBe(true);
  await page.goto("/");
  const recent = page.getByRole("region", { name: "Recent projects" });
  let finish!: () => void;
  const held = new Promise<void>(resolve => { finish = resolve; });
  await page.route("**/api/planner", async route => {
    await held;
    await route.fulfill({ status: 503, json: {} });
  });
  await recent.getByRole("button", { name: /^Untitled \d+$/ }).first().click();
  try {
    await expect(recent.getByRole("status")).toHaveText("Opening project…");
    await snap(page, dir, info, "loading");
  } finally { finish(); }
  await expect(recent.getByRole("alert")).toContainText("That project could not be opened");
  await snap(page, dir, info, "error");
  await page.unroute("**/api/planner");
  await recent.getByRole("button", { name: /^Untitled \d+$/ }).first().click();
  await expect(page).toHaveURL(/\/planner\?project=/);
});

test("Home's output options choose Quality, then a model of that quality, for this job only", async ({ page }) => {
  await page.request.put("/api/settings", { data: { replicateKey: "fake-token", falKey: "fake-token" } });
  await page.goto("/");
  await page.getByRole("button", { name: "Output options" }).click();
  const dialog = page.getByRole("dialog", { name: /output options/i });
  await dialog.getByRole("tab", { name: "Still" }).click();
  await expect(dialog.getByRole("link", { name: /Change models in Settings/ })).toHaveCount(0);
  await dialog.getByRole("combobox", { name: "Quality", exact: true }).click();
  await page.getByRole("option", { name: "Low", exact: true }).click();
  await dialog.getByRole("combobox", { name: "Model", exact: true }).click();
  await expect(page.getByRole("option").first()).toBeVisible();
  const names = await page.getByRole("option").allInnerTexts();
  await page.keyboard.press("Escape");
  expect(names.length).toBeGreaterThan(0);
  for (const name of names) expect(name).toMatch(/Qwen Image 3|Settings default/);
  await expect(dialog.getByRole("combobox", { name: "Quality", exact: true })).toContainText("Low");
});
