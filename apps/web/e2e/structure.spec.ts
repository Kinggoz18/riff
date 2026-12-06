import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "./test";
import { mkdirSync } from "node:fs";
import { seedPlannerPictures as seedPlanner } from "./planner-fixture";
import { openInspector } from "./shot";
import { join } from "node:path";
test.setTimeout(120_000);
const captures = join(process.cwd(), ".artifacts", "structure");
mkdirSync(captures, { recursive: true });
const capture = async (page: Page, name: string) => {
  await page.locator(".kit-canvas img").evaluateAll(async images => { await Promise.all(images.map(image => image instanceof HTMLImageElement ? image.decode().catch(() => undefined) : Promise.resolve())); });
  await page.screenshot({ path: join(captures, `${name}-${test.info().project.name === "mobile" ? "390" : "1440"}.png`), fullPage: false, animations: "disabled" });
};

/**
 * Screen structure: each screen must not bring back controls that were taken out. Run on populated data,
 * so the guards measure the real screen and not an empty one.
 */
const SETTINGS = { onboarded: true, autoTagNewItems: false, storage: { kind: "local", localDir: "files" }, replicateKey: "fake-token", falKey: "fake-token", modelRoles: { planner: "replicate:deepseek-ai/deepseek-v3.1", image: "replicate:bytedance/seedream-4.5", imageEdit: "replicate:bytedance/seedream-4.5", videoPreview: "replicate:kwaivgi/kling-v4.0", videoFinal: "replicate:kwaivgi/kling-v3-omni-video", qaVision: "replicate:google/gemini-3-flash", describe: "replicate:google/gemini-3-flash", depth: "fal:fal-ai/depth-anything-video", segment: "fal:fal-ai/sam-3/video", stemSplit: "fal:fal-ai/demucs", upscale: "replicate:topazlabs/video-upscale" } };


const gone = async (page: Page, names: Array<string | RegExp>) => {
  for (const name of names) await expect(page.getByRole("button", { name }), String(name)).toHaveCount(0);
};

test("Planner Script keeps no jobs panel, summary column or step buttons", async ({ page }) => {
  await seedPlanner(page, test.info().title.slice(0, 12).replace(/\W/g, "") + test.info().project.name);
  await page.goto("/planner");
  await expect(page.getByText(/^This short$/i)).toHaveCount(0);
  await expect(page.getByText(/^Jobs · \d/)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Planner", exact: true })).toHaveClass(/sr-only/);
  await gone(page, ["Back", /^Next:/, "Review shots", "Skip to video", "Delete plan"]);
  await expect(page.locator(".kit-canvas-header")).toBeVisible();
  await expect(page.getByText("Scene (optional)", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Cast and style (optional)", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Generated story", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Let it rip/ })).toHaveCount(1);
  await capture(page, "script-populated");
});

test("Planner Board keeps no step buttons, shot-list tool row or chevron edit tabs", async ({ page }) => {
  await seedPlanner(page, test.info().title.slice(0, 12).replace(/\W/g, "") + test.info().project.name);
  await page.goto("/planner?view=board");
  await gone(page, ["Back", /^Next:/, "Skip to video", "Delete plan", "Review storyboard", "Duplicate", "Remove", "Move earlier", "Move later"]);
  await expect(page.getByRole("tablist", { name: "Shot settings", exact: true })).toHaveCount(0);
  await expect(page.getByRole("tablist", { name: "Shot slides", exact: true })).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Selected shot", exact: true })).toHaveCount(0);
  await expect(page.getByText("Project cast and style", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Recipes", { exact: true })).toHaveCount(0);
  await capture(page, "board-populated");
  await page.getByRole("list", { name: "Shot board", exact: true }).getByRole("button", { name: /^Shot 1:/ }).click();
  await expect(page.getByRole("tablist", { name: "Board view", exact: true })).toHaveCount(0);
  // Selecting a shot never opens the inspector; its toggle does.
  await openInspector(page);
  const inspector = page.locator(".kit-inspector");
  await expect(inspector).toBeVisible();
  await expect(inspector.locator("details[open] > summary")).toContainText("Prompt");
  // The fixing tools (camera, blocking, more pictures, length) wait behind one closed line.
  await expect(inspector.locator("[data-inspector-group='Fix this shot'] > button")).toHaveAttribute("aria-expanded", "false");
  await expect(inspector.locator("details > summary").filter({ hasText: "Camera" })).toHaveCount(0);
  if (test.info().project.name === "desktop") await expect.poll(async () => (await inspector.boundingBox())?.width).toBe(360);
  await capture(page, "board-inspector");
});

test("Planner Watch leaves the player first and keeps no heading or explainer", async ({ page }) => {
  await seedPlanner(page, test.info().title.slice(0, 12).replace(/\W/g, "") + test.info().project.name);
  await page.goto("/planner?view=watch");
  await expect(page.locator("[data-watch]")).toBeVisible();
  await expect(page.getByRole("heading", { name: /^Watch$/i })).toHaveCount(0);
  await expect(page.locator("[data-render-tools]")).toHaveCount(0);
  await gone(page, ["Join draft clips", "Join selected clips", "Review HD generation", "Review resume"]);
  await capture(page, "watch-populated");
});

for (const view of ["script", "board", "watch"]) test(`Planner ${view} has one calm empty state`, async ({ page }) => {
  await page.request.put("/api/settings", { data: SETTINGS });
  await page.request.post("/api/planner", { data: { action: "reset" } });
  await page.goto(`/planner?view=${view}`);
  await expect(page.locator(".kit-canvas-header")).toBeVisible();
  await expect(page.locator(".kit-canvas")).not.toContainText("Loading your project…");
  await capture(page, `${view}-empty`);
});


test("Planner populated grid, type, contrast and pane controls hold", async ({ page }) => {
  await seedPlanner(page, "guards");
  for (const view of ["script", "board", "watch"]) {
    await page.goto(`/planner?view=${view}`);
    await expect(page.locator(".kit-canvas")).not.toContainText("Loading your project…");
    const frames = await page.locator(".kit-canvas-header").evaluateAll(nodes => nodes.map(node => Math.round(node.getBoundingClientRect().height)));
    expect(frames).toEqual([48]);
    expect(await page.locator("main").evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(2);
    const typeErrors = await page.locator(".kit-workspace").evaluate(node => [...node.querySelectorAll("*")].filter(el => el.textContent?.trim() && [...el.childNodes].some(child => child.nodeType === Node.TEXT_NODE && child.textContent?.trim()) && el.getBoundingClientRect().width && el.getBoundingClientRect().height && !el.closest(".sr-only,[aria-hidden=true]")).flatMap(el => { const size = parseFloat(getComputedStyle(el).fontSize); return [11, 13, 15].includes(size) || el.matches("button.kit-icon") ? [] : [`${size}: ${el.textContent?.slice(0, 35)}`]; }));
    expect(typeErrors).toEqual([]);
    const result = await new AxeBuilder({ page }).withRules(["color-contrast"]).analyze(); expect(result.violations).toEqual([]);
    await page.getByRole("button", { name: "Inspector", exact: true }).click(); await expect(page.locator(".kit-inspector")).toBeVisible(); await page.getByRole("button", { name: "Close inspector", exact: true }).click();
    await page.getByRole("button", { name: "Project pane", exact: true }).click(); await expect(page.locator(".kit-project")).toBeVisible(); await page.getByRole("button", { name: "Close project pane", exact: true }).click();
  }
  if (test.info().project.name === "desktop") {
    await page.setViewportSize({ width: 1024, height: 900 }); await page.goto("/planner?view=board");
    expect(await page.locator("main").evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(2);
  }
});

test("with the project pane and the inspector both open, at the narrowest widths that show both, the dock's main button is whole and not covered", async ({ page }) => {
  test.skip(test.info().project.name !== "desktop", "A window width test.");
  await seedPlanner(page, "dock-narrow");
  // Below 900 px the panes are sheets, one at a time over the page; 900 px is the narrowest that shows both beside the canvas.
  for (const width of [900, 1024]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/planner?view=board");
    await expect(page.locator(".kit-canvas")).not.toContainText("Loading your project…");
    const pane = page.getByRole("button", { name: "Project pane", exact: true });
    if (await pane.getAttribute("aria-pressed") !== "true") await pane.click();
    await page.getByRole("list", { name: "Shot board", exact: true }).getByRole("button", { name: /^Shot 1:/ }).click();
    await openInspector(page);
    await expect(page.locator(".kit-project")).toBeVisible();
    const button = page.locator(".plan-dock-primary");
    await expect(button).toBeVisible();
    // The panes slide open over 150 ms, so the button is measured once it has stopped moving.
    let box = (await button.boundingBox())!;
    await expect.poll(async () => { const next = (await button.boundingBox())!; const still = next.x === box.x && next.width === box.width; box = next; return still; }).toBe(true);
    // Inside the window on every side.
    expect(box.x, `${width}`).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, `${width}`).toBeLessThanOrEqual(width);
    expect(box.y + box.height, `${width}`).toBeLessThanOrEqual(900);
    // Nothing sits over its middle or its two ends: what is under each point is the button itself.
    for (const x of [box.x + 4, box.x + box.width / 2, box.x + box.width - 4]) {
      const top = await page.evaluate(([px, py]) => { const el = document.elementFromPoint(px!, py!); return el ? Boolean(el.closest(".plan-dock-primary")) : false; }, [x, box.y + box.height / 2]);
      expect(top, `${width} px, x ${Math.round(x)}`).toBe(true);
    }
    await capture(page, `dock-${width}-both-panes`);
  }
});
