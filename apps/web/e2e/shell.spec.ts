import { expect, test } from "./test";
import { shotDir, snap } from "./shot";

const dir = shotDir("shell");

test.beforeEach(async ({ page }) => {
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 } });
});

test("the top bar has the project, search, activity, guide and settings, and no provider pill", async ({ page }, info) => {
  await page.goto("/generate");
  const phone = page.viewportSize()!.width < 600;
  const bar = page.getByRole("banner");
  await expect(bar.getByRole("link", { name: /riff studio home/i })).toBeVisible();
  await expect(bar.getByRole("button", { name: /^project/i })).toBeVisible();
  await expect(bar.getByRole("button", { name: /search or describe/i })).toBeVisible();
  await expect(bar.getByRole("button", { name: /^activity/i })).toBeVisible();
  // On a phone the project's name gets the room: the Guide is in the Menu drawer instead.
  if (phone) await expect(bar.getByRole("link", { name: /^guide$/i })).toBeHidden();
  else await expect(bar.getByRole("link", { name: /^guide$/i })).toBeVisible();
  await expect(bar.getByRole("link", { name: /^settings/i })).toBeVisible();
  await expect(bar.getByRole("link", { name: /^fal\s*replicate/i })).toHaveCount(0);
  await expect(bar.locator("[data-spent]").first()).toContainText(/Spent \$/);
  for (const control of await bar.locator("button, a").all()) {
    if (!await control.isVisible()) continue;
    const box = await control.boundingBox();
    expect(box?.x).toBeGreaterThanOrEqual(0);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(page.viewportSize()!.width);
    expect(box?.height).toBeGreaterThanOrEqual(44);
  }
  await snap(page, dir, info, "top-bar");
  if (phone) {
    await bar.getByRole("button", { name: "Menu", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Menu", exact: true }).getByRole("link", { name: /^guide$/i })).toBeVisible();
  }
});

test("the key-health dot shows only when no provider key is saved", async ({ page }) => {
  const keys = (await (await page.request.get("/api/settings/providers")).json()) as { fal?: boolean; replicate?: boolean };
  await page.goto("/generate");
  const gear = page.getByRole("banner").getByRole("link", { name: /^settings/i });
  await expect(gear).toBeVisible();
  const name = (await gear.getAttribute("aria-label")) ?? "";
  if (!keys.fal && !keys.replicate) await expect.poll(async () => (await gear.getAttribute("aria-label")) ?? "").toMatch(/needs attention/i);
  else expect(name).toBe("Settings");
});

test("the Activity tray opens with its states, links to history, and closes with Escape", async ({ page }, info) => {
  await page.goto("/generate");
  await page.getByRole("banner").getByRole("button", { name: /^activity/i }).click();
  const tray = page.getByRole("dialog", { name: /^activity$/i });
  await expect(tray).toBeVisible();
  await expect(tray.getByText(/Loading…/)).toBeHidden({ timeout: 10_000 });
  await expect(tray.getByText(/Nothing running|Queued|Working|Ready|Needs you|Failed/).first()).toBeVisible();
  await expect(tray.locator("[data-activity-spent]")).toContainText(/Today \$.*This week \$/);
  await expect(tray.getByRole("link", { name: /all history/i })).toHaveAttribute("href", "/usage");
  await snap(page, dir, info, "activity");
  await page.keyboard.press("Escape");
  await expect(tray).toBeHidden();
});

test("the project menu opens as a list and closes", async ({ page }) => {
  await page.goto("/planner");
  await page.getByRole("banner").getByRole("button", { name: /^project/i }).click();
  const menu = page.getByRole("dialog", { name: /^projects$/i });
  await expect(menu).toBeVisible();
  await expect(menu.getByText(/Loading…/)).toBeHidden({ timeout: 10_000 });
  await expect(menu.getByRole("option").first().or(menu.getByText(/No projects yet/))).toBeVisible();
  await expect(menu.getByRole("button", { name: /^New project$/ })).toBeVisible();
  await expect(menu.getByRole("button", { name: /^Copy project$/ })).toBeVisible();
  await expect(menu.getByRole("button", { name: /^Delete$/ })).toBeVisible();
  await menu.getByRole("button", { name: /^close/i }).click();
  await expect(menu).toBeHidden();
});

test("Assets and History have no inspector toggle", async ({ page }) => {
  for (const path of ["/library", "/usage"]) {
    await page.goto(path);
    await expect(page.getByRole("button", { name: "Inspector", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Project pane", exact: true })).toHaveCount(0);
  }
});

test("New project gives a blank short from the menu, and pressing it again does not pile up empty ones", async ({ page }) => {
  await page.goto("/planner");
  const count = async () => ((await (await page.request.get("/api/projects")).json()) as { items: Array<{ id: string }> }).items.length;
  const press = async () => {
    await page.getByRole("banner").getByRole("button", { name: /^project/i }).click();
    const menu = page.getByRole("dialog", { name: /^projects$/i });
    await expect(menu.getByText(/Loading…/)).toBeHidden({ timeout: 10_000 });
    await menu.getByRole("button", { name: /^New project$/ }).click();
    await expect(menu).toBeHidden();
  };
  const before = await count();
  await press();
  // A new project is made, unless an untouched empty one was already there to hand back.
  await expect.poll(count).toBeGreaterThanOrEqual(before);
  const after = await count();
  expect(after).toBeLessThanOrEqual(before + 1);
  await expect(page.getByRole("banner").getByRole("button", { name: /^project/i })).toContainText(/Untitled \d+/);
  // The project just handed over is untouched, so a second press hands it back and adds nothing.
  await press();
  await expect.poll(count).toBe(after);
});

test("a sentence typed into search starts Create with those words", async ({ page }) => {
  await page.goto("/library");
  await page.keyboard.press("ControlOrMeta+k");
  const dialog = page.getByRole("dialog", { name: /search riff studio/i });
  await expect(page.getByRole("combobox", { name: /^search$/i })).toBeFocused();
  await page.keyboard.type("A fox runs across a snowy field");
  await expect(dialog.getByRole("option").first()).toContainText(/Make this in Create/);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/generate$/);
  await expect(page.getByRole("textbox", { name: /shot|prompt|describe/i }).first()).toHaveValue(/A fox runs across a snowy field/);
});

test("slash commands open Plan, Edit and Recast", async ({ page }) => {
  for (const [typed, url] of [["/plan a short about a lighthouse", /\/planner/], ["/edit", /\/editor/], ["/recast", /\/recast/]] as const) {
    await page.goto("/library");
    await expect(page.getByRole("banner").getByRole("button", { name: /search or describe/i })).toBeVisible();
    await page.keyboard.press("ControlOrMeta+k");
    const box = page.getByRole("combobox", { name: /^search$/i });
    await expect(box).toBeFocused();
    await page.keyboard.type(typed);
    await expect(page.getByRole("option").first()).toContainText(/Plan|Editor|Recast/);
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(url);
  }
});

test("the rail is 72px wide with the tool in use shown as a soft tile with a pink icon, not a pink fill", async ({ page }, info) => {
  await page.goto("/generate");
  if (info.project.name === "mobile") await page.getByRole("button", { name: "Menu", exact: true }).click();
  const rail = info.project.name === "mobile" ? page.getByRole("dialog", { name: "Menu", exact: true }) : page.locator("aside.rail");
  if (info.project.name === "desktop") expect((await rail.boundingBox())?.width).toBe(72);
  const on = rail.getByRole("link", { name: /^create$/i });
  await expect(on).toHaveAttribute("aria-current", "page");
  const tile = await on.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(tile).not.toMatch(/rgba\(0, 0, 0, 0\)|transparent/);
  expect(tile).not.toBe("rgb(255, 63, 164)");
  expect(await on.locator("svg").evaluate((el) => getComputedStyle(el).color)).toBe("rgb(255, 63, 164)");
  // Under its icon in the rail the name is a caption; beside it in the menu drawer it is body text.
  expect(await on.locator(".label").evaluate((el) => getComputedStyle(el).fontSize)).toBe(info.project.name === "mobile" ? "15px" : "11px");
});

test("Activity shows the running count beside Spent while work is going", async ({ page }) => {
  test.setTimeout(180_000);
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14, replicateKey: "fake-token", falKey: "fake-token", modelRoles: { planner: "replicate:deepseek-ai/deepseek-v3.1", image: "replicate:bytedance/seedream-4.5", imageEdit: "replicate:bytedance/seedream-4.5", videoPreview: "replicate:kwaivgi/kling-v4.0", videoFinal: "replicate:kwaivgi/kling-v3-omni-video", qaVision: "replicate:google/gemini-3-flash", describe: "replicate:google/gemini-3-flash", depth: "fal:fal-ai/depth-anything-video", segment: "fal:fal-ai/sam-3/video", stemSplit: "fal:fal-ai/demucs", upscale: "replicate:topazlabs/video-upscale" } } });
  const made = await (await page.request.post("/api/jobs", { data: { output: "video", groupId: `group_act_${Date.now()}`, prompt: `[slow] a boat ${Date.now()}`, durationSec: 4, aspectRatio: "16:9", resolution: "480p" } })).json() as { id: string };
  await page.goto("/library");
  const button = page.getByRole("banner").getByRole("button", { name: /^activity/i });
  await expect(button).toHaveAccessibleName(/working/i, { timeout: 20_000 });
  await expect(page.locator("[data-activity-count]").first()).toHaveText(/^[1-9]/);
  await expect(button.locator("[data-provider-health]")).toHaveAttribute("data-provider-health", "on");
  await expect(button.locator("[data-spent]")).toContainText(/Spent \$/);
  await page.request.post(`/api/jobs/${made.id}`, { data: { action: "cancel" } });
  // Stop cancels only queued work: a take that is already running finishes by itself, so the count clears when it does.
  await expect.poll(async () => (await button.getAttribute("aria-label")) ?? "", { timeout: 120_000 }).not.toMatch(/working/i);
  await expect(button).toHaveAccessibleName(/providers connected/i);
  await expect(page.locator("[data-activity-count]").first()).toHaveText(/^[1-9]/);
});
