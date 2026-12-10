import { expect, test } from "./test";
import { shotDir, snap } from "./shot";

const navDir = shotDir("nav");
const layoutDir = shotDir("nav-2");

test.beforeEach(async ({ page }) => {
  await page.request.put("/api/settings", {
    data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 },
  });
});

test("rail lists home, explore and the six tools; the top bar holds the project, search, activity, guide and settings", async ({ page }, info) => {
  await page.goto("/generate");
  await expect(page.getByRole("heading", { name: /^create$/i })).toBeVisible();
  const mobile = info.project.name === "mobile";
  const bar = page.getByRole("banner");
  await expect(bar.getByRole("link", { name: /riff studio home/i })).toBeVisible();
  await expect(bar.getByRole("link", { name: /^settings/i })).toBeVisible();
  // On a phone the project's name gets the room: the Guide is in the Menu drawer instead of the top bar.
  if (mobile) await expect(bar.getByRole("link", { name: /^guide$/i })).toBeHidden();
  else await expect(bar.getByRole("link", { name: /^guide$/i })).toBeVisible();
  await expect(bar.getByRole("button", { name: /search or describe/i })).toBeVisible();
  await expect(bar.getByRole("button", { name: /^activity/i })).toBeVisible();
  if (mobile) {
    await page.getByRole("button", { name: /^menu$/i }).click();
    await expect(page.getByRole("dialog", { name: /^menu$/i })).toBeVisible();
    await expect(page.getByRole("dialog", { name: /^menu$/i }).getByRole("link", { name: /^guide$/i })).toBeVisible();
  }
  const nav = (mobile ? page.getByRole("dialog", { name: /^menu$/i }) : page).getByRole("navigation", { name: /^app$/i });
  const names = await nav.getByRole("link").allTextContents();
  expect(names.map((name) => name.trim().toLowerCase())).toEqual(["home", "explore", "create", "recast", "planner", "editor", "assets", "history"]);
  await expect(nav.getByRole("link", { name: /^create$/i })).toHaveAttribute("aria-current", "page");
  if (!mobile) {
    const logo = bar.getByRole("img", { name: /^riff$/i });
    await expect(logo).toBeVisible();
    const box = await logo.boundingBox();
    expect(box?.width).toBeGreaterThan(70);
    expect(box?.width).toBeLessThan(160);
  }
  await snap(page, navDir, info, "generate-rail");
});

test("search opens with the keyboard, finds a setting, and opens it", async ({ page }) => {
  await page.goto("/library");
  await expect(page.getByRole("navigation", { name: /^app$/i }).or(page.getByRole("button", { name: /^menu$/i })).first()).toBeVisible();
  await page.keyboard.press("ControlOrMeta+k");
  const dialog = page.getByRole("dialog", { name: /search riff studio/i });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("combobox", { name: /^search$/i })).toBeFocused();
  await page.keyboard.type("storage");
  await expect(dialog.getByRole("option", { name: /^storage/i })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/settings\/storage$/);
  await page.keyboard.press("ControlOrMeta+k");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("home marks Home and offers the six starts as plain links", async ({ page }, info) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /^what are we making\?$/i })).toBeVisible();
  const line = page.locator("[data-home-context]");
  for (const name of ["UGC ad", "Influencer", "Explainer", "Music video", "Product demo", "Short story"]) await expect(line.getByRole("button", { name })).toBeVisible();
  await expect(page.getByRole("region", { name: /^start from$/i })).toHaveCount(0);
  if (info.project.name !== "mobile") await expect(page.getByRole("navigation", { name: /^app$/i }).getByRole("link", { name: /^home$/i })).toHaveAttribute("aria-current", "page");
});

test("rail stays put while the page content scrolls", async ({ page }, info) => {
  const mobile = info.project.name === "mobile";
  await page.goto("/settings/models");
  if (mobile) {
    await page.getByRole("button", { name: /^menu$/i }).click();
    await expect(page.getByRole("dialog", { name: /^menu$/i })).toBeVisible();
  }
  const rail = mobile ? page.getByRole("dialog", { name: /^menu$/i }) : page.getByRole("complementary", { name: /^rail$/i });
  await expect(rail).toBeVisible();
  const before = await rail.boundingBox();
  if (mobile) {
    await rail.evaluate((el) => {
      el.scrollTop = 80;
    });
  } else {
    await page.getByRole("radio", { name: "Custom", exact: true }).check();
    const roles = page.locator("details.settings-model-roles");
    if (await roles.getAttribute("open") === null) await roles.getByText("Model roles", { exact: true }).click();
    const canvas = page.getByRole("region", { name: "Settings canvas", exact: true });
    await canvas.getByRole("button", { name: "Save", exact: true }).scrollIntoViewIfNeeded();
    expect(await canvas.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  }
  const after = await rail.boundingBox();
  expect(before).toBeTruthy();
  expect(after).toBeTruthy();
  expect(after?.y).toBe(before?.y);
  await snap(page, layoutDir, info, "settings-rail-scroll", false);
});

test("app pages do not draw corner slashes over the canvas", async ({ page }) => {
  await page.goto("/generate");
  await expect(page.getByRole("heading", { name: /^create$/i })).toBeVisible();
  await expect(page.locator(".slash-layer-under")).toHaveCount(0);
});

test("settings rail goes to create without the browser back button", async ({ page }) => {
  await page.goto("/settings/models");
  await expect(page.getByRole("heading", { name: /^settings/i })).toBeVisible();
  const nav = page.getByRole("navigation", { name: /^app$/i });
  if (await page.getByRole("button", { name: /^menu$/i }).isVisible()) {
    await page.getByRole("button", { name: /^menu$/i }).click();
    await page.getByRole("dialog", { name: /^menu$/i }).getByRole("link", { name: /^create$/i }).click();
  } else {
    await nav.getByRole("link", { name: /^create$/i }).click();
  }
  await expect(page).toHaveURL(/\/generate/);
  await expect(page.getByRole("heading", { name: /^create$/i })).toBeVisible();
});

test("navigation reaches its destination and returns focus after drawer dismissal", async ({ page }, info) => {
  await page.goto("/generate");
  const mobile = info.project.name === "mobile";
  const menu = page.getByRole("button", { name: /^menu$/i });
  if (mobile) {
    await menu.click();
    const drawer = page.getByRole("dialog", { name: /^menu$/i });
    await expect(drawer).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect(menu).toBeFocused();
    await menu.click();
  }
  const nav = mobile ? page.getByRole("dialog", { name: /^menu$/i }) : page.getByRole("navigation", { name: /^app$/i });
  const reads: string[] = [];
  page.on("request", request => { if (request.method() === "GET" && new URL(request.url()).pathname === "/api/history") reads.push(request.url()); });
  await nav.getByRole("link", { name: /^history$/i }).click();
  await expect(page).toHaveURL(/\/usage$/);
  await expect(page.getByRole("heading", { name: /^history$/i })).toBeVisible();
  await expect.poll(() => reads.length).toBe(1);
  if (mobile) await expect(page.getByRole("dialog", { name: /^menu$/i })).toBeHidden();
  await snap(page, navDir, info, "navigation-destination");
});
