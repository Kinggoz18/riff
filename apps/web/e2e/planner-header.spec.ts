import { expect, test } from "./test";
import { plannerSetup } from "./planner-fixture";
import { shotDir, snap } from "./shot";

const dir = shotDir("planner-header");

test.afterEach(async ({ page }) => { await page.request.post("/api/planner", { data: { action: "reset" } }); });

test("with both panes open the Planner header keeps its views whole, and the board toggles stay reachable", async ({ page }, info) => {
  await plannerSetup(page);
  await page.request.post("/api/planner", { data: { action: "reset" } });
  expect((await page.request.post("/api/planner", { data: { action: "add-shot", patch: { prompt: "A courier crosses the street at dusk.", durationSec: 4 } } })).ok()).toBe(true);
  await page.goto("/planner?view=board");
  const header = page.locator(".planner-kit .kit-canvas-header");
  await expect(header).toBeVisible();
  if (info.project.name !== "mobile") {
    // Panes start closed: open both the way a person does, from their toggles.
    for (const pane of ["project", "inspector"] as const) {
      const toggle = page.locator(`[data-pane-toggle='${pane}']`);
      if ((await toggle.getAttribute("aria-pressed")) !== "true") await toggle.click();
      await expect(toggle).toHaveAttribute("aria-pressed", "true");
    }
    await expect(page.locator("[data-pane='project']")).toHaveCount(1);
    await expect(page.locator(".kit-inspector")).toBeVisible();
  }
  const box = await page.evaluate(() => {
    const views = document.querySelector(".planner-kit .kit-header-views")!;
    const h = views.closest(".kit-canvas-header")!.getBoundingClientRect();
    const actions = views.closest(".kit-canvas-header")!.querySelector(".kit-header-actions")!;
    const shown = [...actions.querySelectorAll("button, [role=status]")].map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0);
    const tabs = [...views.querySelectorAll("button, a")].map((el) => { const r = el.getBoundingClientRect(); return { text: el.textContent?.trim(), right: r.right, clipped: (el as HTMLElement).scrollWidth > (el as HTMLElement).clientWidth + 1 }; });
    return { right: h.right, actionsLeft: Math.min(...shown.map((r) => r.left)), viewsRight: views.getBoundingClientRect().right, viewsScroll: (views as HTMLElement).scrollWidth - (views as HTMLElement).clientWidth, tabs };
  });
  await snap(page, dir, info, "board-header");
  expect(box.viewsScroll, "the views are cut off").toBeLessThanOrEqual(1);
  expect(box.viewsRight, "an action runs over the views").toBeLessThanOrEqual(box.actionsLeft + 1);
  for (const tab of box.tabs) { expect(tab.clipped, `${tab.text} is clipped`).toBe(false); expect(tab.right).toBeLessThanOrEqual(box.right); }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  await snap(page, dir, info, "board-both-panes");
  await page.getByRole("button", { name: "Plan tools", exact: true }).click();
  const tools = page.getByRole("menu", { name: "Plan tools" });
  const showCast = tools.getByRole("menuitemcheckbox", { name: "Show cast", exact: true });
  await expect(showCast).toHaveAttribute("aria-checked", "false");
  await showCast.click();
  await page.getByRole("button", { name: "Plan tools", exact: true }).click();
  await expect(tools.getByRole("menuitemcheckbox", { name: "Show cast", exact: true })).toHaveAttribute("aria-checked", "true");
});
