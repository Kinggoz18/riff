import { CATALOG } from "../../../packages/core/src/tools/catalog.js";
import { WORKS } from "../../../packages/core/src/tools/works.js";
import { DEPLOYMENT_NAME, expect, test, type Page } from "./test";
import { openInspector, shotDir, snap } from "./shot";

// One spec for both deployments: it reads the deployment the app was built as and checks what that deployment shows. Run it once
// with RIFF_DEPLOYMENT unset (the free app) and once with RIFF_DEPLOYMENT=online.
const dir = shotDir(`deployment-${DEPLOYMENT_NAME}`);
const ONLINE = DEPLOYMENT_NAME === "online";
// What `deployment.ts` says, from the outside: the online service leaves out these tools, and the free app shows them all,
// unmarked. Unit tests hold the record itself.
const LEFT_OUT_ONLINE = new Set(["recast-guided", "blocking", "extensions"]);
const stateOf = (tool: string | undefined) => (tool && ONLINE && LEFT_OUT_ONLINE.has(tool) ? "hidden" : "on");

async function onboard(page: Page) {
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 } });
}

test.beforeEach(async ({ page }) => {
  await onboard(page);
});

test("the rail, the command search and Settings show only this deployment's tools", async ({ page }, info) => {
  await page.goto("/");
  // Phones hide the rail; the Menu drawer holds the same tool list.
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  const phone = await menu.isVisible();
  if (phone) await menu.click();
  const rail = (phone ? page.getByRole("dialog", { name: "Menu" }) : page).getByRole("navigation", { name: "App" }).first();
  await expect(rail.getByRole("link", { name: /^Create/ })).toBeVisible();
  await expect(rail.getByRole("link", { name: /Planner/ })).toBeVisible();
  await snap(page, dir, info, "home");
  if (phone) {
    await page.getByRole("button", { name: "Close menu", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Menu" })).toHaveCount(0);
  }

  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog");
  await expect(palette).toBeVisible();
  await expect(palette.getByText("Planner", { exact: true })).toHaveCount(1);
  await expect(palette.getByText("Extensions and MCP", { exact: true })).toHaveCount(ONLINE ? 0 : 1);
  await page.keyboard.press("Escape");

  await page.goto("/settings/keys");
  const sections = page.getByRole("navigation", { name: "Settings" });
  if (await sections.isVisible()) await expect(sections.getByRole("link", { name: "Extensions" })).toHaveCount(ONLINE ? 0 : 1);
});

test("a hidden tool's pages and API answer 404, and the shared project actions still work", async ({ page }) => {
  for (const path of ["/planner", "/planner?view=board", "/settings/extensions"]) {
    const response = await page.goto(path);
    if (ONLINE && !path.startsWith("/planner")) {
      expect(response?.status(), path).toBe(404);
      await expect(page.getByRole("heading", { name: "That page is not here", exact: true })).toBeVisible();
    } else {
      expect(response?.status(), path).toBe(200);
    }
  }
  const blocking = await page.request.post("/api/blocking/scene", { data: {} });
  const extensions = await page.request.get("/api/extensions");
  if (ONLINE) {
    expect(blocking.status()).toBe(404);
    expect(extensions.status()).toBe(404);
  } else {
    expect(blocking.status()).not.toBe(404);
    expect(extensions.status()).toBe(200);
  }
  // Projects are shared by every tool and live on the Planner's route, which every deployment serves.
  const made = await page.request.post("/api/planner", { data: { action: "create-project" } });
  expect(made.ok()).toBe(true);
  // The Planner's own actions run too; this one names no film, so it is refused for that.
  const plan = await page.request.post("/api/planner", { data: { action: "render" } });
  expect(plan.ok()).toBe(false);
  expect((await plan.json()).message).not.toContain("not part of this version");
});

test("Explore lists only this deployment's tools and works, with no mark on any", async ({ page }, info) => {
  await page.goto("/explore");
  const tools = CATALOG.filter((row) => row.kind === "tool" && stateOf(row.deploymentTool) !== "hidden");
  await expect(page.locator(".explore-tools-row > li")).toHaveCount(tools.length);
  const works = WORKS.filter((work) => stateOf(CATALOG.find((row) => row.id === work.entry)?.deploymentTool) !== "hidden");
  await expect(page.getByRole("list", { name: "Works made in Riff" }).locator(":scope > li")).toHaveCount(works.length);
  await expect(page.locator("main").getByText("Under development")).toHaveCount(0);
  await snap(page, dir, info, "explore");
  const planner = await page.goto("/features/planner");
  expect(planner?.status()).toBe(200);
  const guided = await page.goto("/features/swap");
  expect(guided?.status()).toBe(ONLINE ? 404 : 200);
});

test("Explore opens before setup or sign-in only where the deployment makes it public", async ({ page, browser }) => {
  if (ONLINE) {
    // A visitor with no session: the public pages render, with only Sign in in the top bar, and call nothing that answers 401.
    const visitor = await browser.newPage();
    const refused: string[] = [];
    visitor.on("response", (res) => { if (res.status() === 401) refused.push(new URL(res.url()).pathname); });
    for (const path of ["/explore", "/tools/video", "/features/cameras"]) {
      await visitor.goto(path);
      await expect(visitor, path).toHaveURL(new RegExp(`${path}$`));
      await expect(visitor.getByRole("link", { name: "Sign in", exact: true }), path).toBeVisible();
      await expect(visitor.getByRole("link", { name: "Settings" }), path).toHaveCount(0);
    }
    await visitor.waitForTimeout(1500);
    expect(refused).toEqual([]);
    await visitor.goto("/generate");
    await expect(visitor).toHaveURL(/\/sign-in\?next=%2Fgenerate$/);
    await visitor.close();
    return;
  }
  await page.request.put("/api/settings", { data: { onboarded: false } });
  for (const path of ["/explore", "/tools/video", "/features/cameras"]) {
    await page.goto(path);
    await expect(page, path).toHaveURL(/\/onboarding/);
  }
  await onboard(page);
});

test("Recast offers only this deployment's models and modes", async ({ page }, info) => {
  await page.goto("/settings/models");
  const field = page.locator("[data-recast-model]");
  if (ONLINE) {
    await expect(field.locator("[data-recast-model-only]")).toHaveText("One-step recast");
    await page.goto("/recast");
    // The modes are Recast settings, in the inspector, which starts closed; open it so a missing tab list means no modes.
    await openInspector(page);
    await expect(page.getByRole("tablist", { name: "Mode" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Motion guide/ })).toHaveCount(0);
  } else {
    await expect(field.getByRole("combobox", { name: "Recast video model" })).toBeVisible();
    await page.goto("/recast");
    await openInspector(page);
    const modes = page.getByRole("tablist", { name: "Mode" });
    await expect(modes).toBeVisible();
    await expect(modes.getByRole("tab")).toHaveText(["Motion transfer", "Object swap", "Restyle"]);
    await modes.getByRole("tab", { name: "Object swap" }).click();
    await expect(modes.getByRole("tab", { name: "Object swap" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByText("Choose which part of the source to replace.")).toBeVisible();
  }
  await snap(page, dir, info, "recast");
});

test("Settings shows the online service's fixed limits and refuses a change", async ({ page }) => {
  test.skip(!ONLINE, "The free app's limits are set in Settings.");
  await page.goto("/settings/budget");
  await expect(page.locator("[data-budget-fixed]")).toBeVisible();
  const refused = await page.request.put("/api/settings", { data: { budget: { perJobCalls: 99, perProjectCalls: 99, perJobRetries: 9, perProjectRetries: 99 } } });
  expect(refused.status()).toBe(400);
});

test("Models and Quality are each person's own where the service owns the settings, and the free app's are unchanged", async ({ page }) => {
  await page.goto("/settings/quality");
  await expect(page.locator('[data-quality-mode="fast"]')).toBeVisible();
  if (!ONLINE) {
    await expect(page.locator("[data-quality-own-choice]")).toHaveCount(0);
    await expect(page.locator("#draft-takes")).toBeVisible();
    await page.goto("/settings/models");
    await expect(page.locator("[data-models-own]")).toHaveCount(0);
    return;
  }
  try {
    // Fast and Medium until the person chooses; the drafts count is the service's, so it is not offered.
    await expect(page.locator("[data-quality-own-choice]")).toBeVisible();
    await expect(page.locator("#draft-takes")).toHaveCount(0);
    await expect(page.locator('[data-quality-mode="fast"] input')).toBeChecked();
    await page.locator('[data-quality-mode="careful"]').click();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
    await page.reload();
    await expect(page.locator('[data-quality-mode="careful"] input')).toBeChecked();

    await page.goto("/settings/models");
    await expect(page.locator("[data-models-own]")).toBeVisible();
    await expect(page.getByRole("radio", { name: "Medium" })).toBeChecked();
    await page.getByRole("radio", { name: "High" }).check();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("radio", { name: "High" })).toBeChecked();
    // The snapshot the screens read carries the person's choices.
    const snap = await (await page.request.get("/api/settings")).json() as { choices: unknown; qa: { mode: string } };
    expect(snap.choices).toEqual({ tier: "high", qa: "careful", carefulOffered: true });
    expect(snap.qa.mode).toBe("careful");
    expect((await page.request.put("/api/settings/choices", { data: { tier: "ultra" } })).status()).toBe(400);
  } finally {
    await page.request.put("/api/settings/choices", { data: { tier: "medium", qa: "fast" } });
  }
});
