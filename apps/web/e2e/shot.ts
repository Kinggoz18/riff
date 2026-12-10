import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, type TestInfo } from "@playwright/test";

export async function hideDevBadge(page: Page) {
  await page.addStyleTag({
    content: "nextjs-portal, [data-next-badge-root] { display: none !important; }",
  });
}

/** Pick an option from the custom Settings/onboarding Select (role=combobox). */
export async function pickSelect(page: Page, label: RegExp, option: RegExp) {
  const box = page.getByRole("combobox", { name: label });
  await box.scrollIntoViewIfNeeded();
  await box.click();
  const opt = page.getByRole("option", { name: option });
  await opt.scrollIntoViewIfNeeded();
  await opt.click();
}

/**
 * Checks the Spent figure. A phone's top bar keeps the provider dot and count, and the figure is in the Activity tray there,
 * which is opened for the check and closed after it.
 */
export async function expectSpent(page: Page, text: string | RegExp, opts: { not?: boolean; timeout?: number } = {}) {
  const phone = page.viewportSize()!.width < 600;
  const tray = page.getByRole("dialog", { name: "Activity", exact: true });
  if (phone) await page.getByRole("banner").getByRole("button", { name: /^activity\b/i }).click();
  const figure = (phone ? tray : page.getByRole("banner")).locator("[data-spent]");
  try {
    if (opts.not) await expect(figure).not.toContainText(text, { timeout: opts.timeout });
    else await expect(figure).toContainText(text, { timeout: opts.timeout });
  } finally {
    if (phone) {
      await tray.getByRole("button", { name: "Close", exact: true }).click();
      await expect(tray).toBeHidden();
    }
  }
}

/** Pick a custom Select option by its value attribute. */
export async function pickSelectValue(page: Page, label: RegExp, value: string, within?: string) {
  const box = (within ? page.locator(within) : page).getByRole("combobox", { name: label });
  await box.scrollIntoViewIfNeeded();
  await box.click();
  const opt = page.locator(`[role="option"][data-value="${value}"]`);
  await opt.scrollIntoViewIfNeeded();
  await opt.click();
}

export function shotDir(runId: string) {
  const dir = join(process.cwd(), ".artifacts", runId, "screenshots");
  mkdirSync(dir, { recursive: true });
  return dir;
}

export async function snap(page: Page, dir: string, info: TestInfo, stem: string, fullPage = true) {
  const routes = process.env.RIFF_CAPTURE_ROUTES?.split(",").filter(Boolean);
  if (routes?.length && !routes.includes(new URL(page.url()).pathname)) return;
  await hideDevBadge(page);
  const name = info.project.name === "mobile" ? `${stem}-390.png` : `${stem}-1440.png`;
  await page.screenshot({ path: join(dir, name), fullPage });
}

export async function openEditorControls(page: Page, group: "Clip" | "Effects" | "Tracks" | "Generation" | "Review" | "Photo") {
  await page.locator(".editor-v3.editor-ready").waitFor();
  const inspector = page.locator(".kit-inspector");
  const toggle = page.getByRole("button", { name: "Inspector", exact: true });
  if (await toggle.getAttribute("aria-pressed") !== "true") await toggle.click();
  await inspector.getByRole("tab", { name: group === "Review" ? "Review" : "Settings", exact: true }).click();
  const sections = group === "Effects" ? ["Clip", "Look"] : group === "Tracks" ? ["Tracks"] : group === "Generation" ? ["Fix"] : group === "Clip" ? ["Clip"] : group === "Photo" ? ["Photo"] : [];
  for (const label of sections) {
    const section = inspector.locator("details.kit-inspector-section").filter({ has: page.locator("summary > .label", { hasText: new RegExp(`^${label}$`) }) });
    if (await section.getAttribute("open") === null) await section.locator("summary").click();
  }
}
export async function closeEditorControls(page: Page) {
  await closeInspector(page);
}
export async function editorClipMenu(page: Page) {
  await closeEditorControls(page);
  await page.locator(".timeline-item").filter({ has: page.locator(".timeline-block[aria-pressed=true]") }).getByRole("button", { name: "Clip actions", exact: true }).click();
  const menu = page.getByRole("menu", { name: "Clip actions", exact: true });
  await menu.waitFor({ state: "visible" });
  return menu;
}
export async function openEditorAssets(page: Page) {
  await closeEditorControls(page);
  const pane = page.getByRole("complementary", { name: "Project pane", exact: true });
  if (!await pane.isVisible()) await page.getByRole("button", { name: "Project pane", exact: true }).click();
  await pane.getByRole("tab", { name: "Assets", exact: true }).click();
  return pane;
}
export async function openEditorExport(page: Page) {
  await closeEditorControls(page);
  await page.locator(".kit-canvas-header").getByRole("button", { name: "Export", exact: true }).click();
  return page.getByRole("dialog", { name: "Export edit", exact: true });
}
export async function exportEditor(page: Page) {
  const dialog = await openEditorExport(page);
  await dialog.getByRole("button", { name: "Export video", exact: true }).click();
}

/**
 * Presses Let it rip. On Planner's Board and Watch the render bar first asks with its scope and price, so a second press confirms;
 * on Script and everywhere else there is nothing to confirm.
 */
export async function rip(page: Page) {
  await page.getByRole("button", { name: /^let it rip/i }).click();
  const ask = page.getByRole("dialog", { name: /^confirm generation$/i });
  if (await ask.isVisible().catch(() => false) || await ask.waitFor({ state: "visible", timeout: 1200 }).then(() => true).catch(() => false)) {
    await ask.getByRole("button", { name: /^let it rip$/i }).click();
  }
}

/** The shot's fixing tools (camera, blocking, more pictures, length and join) sit behind one closed line: open it. */
export async function openFixTools(page: Page) {
  const group = page.locator(".kit-inspector [data-inspector-group='Fix this shot'] > button");
  if (await group.getAttribute("aria-expanded") !== "true") await group.click();
}

/** Open one of the selected shot's collapsed sections (Prompt, Camera, Frames, Cast, Look) from its one-line summary. */
export async function openShotSection(page: Page, name: "Prompt" | "Camera" | "Blocking" | "Frames" | "Cast" | "Look" | "More pictures" | "Length & join") {
  const inspector = page.locator(".kit-inspector");
  const toggle = page.getByRole("button", { name: "Inspector", exact: true });
  // Selecting a shot never opens the inspector; its toggle does.
  if (await toggle.getAttribute("aria-pressed") !== "true") await toggle.click();
  await inspector.waitFor({ state: "visible" });
  await inspector.getByRole("tab", { name: "Settings", exact: true }).click();
  if (["Camera", "Blocking", "More pictures", "Length & join"].includes(name)) await openFixTools(page);
  const section = inspector.locator("details.kit-inspector-section").filter({ has: page.locator("summary > .label", { hasText: new RegExp(`^${name}$`) }) });
  if (!await section.getAttribute("open").then(value => value !== null)) await section.locator("summary").click();
}

/** The Plan tools menu: plan, shots, view and recipes, then Open in Editor, Stop and Delete plan. Items are menu items. */
export async function openPlanTools(page: Page) {
  await closeInspector(page);
  await page.getByRole("button", { name: "Plan tools", exact: true }).click();
  const menu = page.getByRole("menu", { name: "Plan tools", exact: true });
  await menu.waitFor({ state: "visible" });
  return menu;
}

/** Plan options on the Script view: planning output, aspect ratio and format sit behind one chip. */
export async function openPlanOptions(page: Page) {
  await closeInspector(page);
  const options = page.locator("[data-plan-options]:visible").first();
  if (!await options.count()) {
    // A narrow header keeps Plan options in Plan tools.
    await page.getByRole("button", { name: "Plan tools", exact: true }).click();
    await page.getByRole("menu", { name: "Plan tools" }).getByRole("menuitem", { name: "Plan options", exact: true }).click();
    return;
  }
  if (await options.evaluate(node => node.tagName === "BUTTON")) await options.click(); else await options.getByRole("button").click();
}
export async function closePlanOptions(page: Page) {
  await page.getByRole("dialog", { name: "Plan options", exact: true }).getByRole("button", { name: "Close", exact: true }).click();
}

/** Panes change only from their toggle: open the inspector when a step needs it. */
export async function openInspector(page: Page) {
  const toggle = page.getByRole("button", { name: "Inspector", exact: true });
  if (await toggle.getAttribute("aria-pressed") !== "true") await toggle.click();
  await page.locator(".kit-inspector").waitFor({ state: "visible" });
}

export async function closeInspector(page: Page) {
  const close = page.getByRole("button", { name: "Close inspector", exact: true });
  const toggle = page.getByRole("button", { name: "Inspector", exact: true });
  const opening = await toggle.count() > 0 && await toggle.getAttribute("aria-pressed") === "true";
  if (opening || await close.isVisible()) {
    await close.click();
    await page.locator(".kit-inspector").waitFor({ state: "hidden" });
  }
}
export async function shotMenu(page: Page, number: number) {
  await closeInspector(page);
  const menu = page.getByRole("menu", { name: `Shot ${number} actions`, exact: true });
  // A click while the last change is still saving is not taken, so it is tried again until the menu opens.
  await expect(async () => {
    if (!await menu.isVisible()) await page.getByRole("button", { name: `Shot ${number} actions`, exact: true }).click();
    await menu.waitFor({ state: "visible", timeout: 2000 });
  }).toPass({ timeout: 20_000 });
  return menu;
}
export async function openReview(page: Page) {
  const inspector = page.locator(".kit-inspector");
  const toggle = page.getByRole("button", { name: "Inspector", exact: true });
  // Panes start closed: the inspector's own toggle opens it on the selected shot.
  if (await toggle.getAttribute("aria-pressed") !== "true") await toggle.click();
  await inspector.waitFor({ state: "visible" });
  await inspector.getByRole("tab", { name: "Review", exact: true }).click(); return inspector;
}
export async function generationOptions(page: Page, option: RegExp) { await closeInspector(page); const menu = await openPlanTools(page); await menu.getByRole("menuitem", { name: "Plan options", exact: true }).click(); await page.getByRole("dialog", { name: "Plan options", exact: true }).getByRole("group", { name: "What to make next", exact: true }).getByRole("button", { name: option }).click(); }

/** Create has one output popover and one inspector; helpers follow the visible controls at both widths. */
export async function createSection(page: Page, name: "Shot" | "Scene" | "Stand-ins" | "Moments" | "Camera path" | "Cast & references" | "Frames" | "Look" | "Advanced") {
  await page.locator(".create-ready").waitFor({ state: "visible" });
  const output = page.getByRole("dialog", { name: "Output settings", exact: true });
  if (await output.isVisible()) await output.getByRole("button", { name: "Done", exact: true }).click();
  const pane = page.locator(".kit-inspector");
  const toggle = page.getByRole("button", { name: "Inspector", exact: true });
  if (await toggle.getAttribute("aria-pressed") !== "true") await toggle.click();
  await pane.getByRole("tab", { name: "Settings", exact: true }).click();
  const section = pane.locator("details.kit-inspector-section").filter({ has: page.locator("summary > .label", { hasText: new RegExp(`^${name}$`) }) });
  if (await section.getAttribute("open") === null) await section.locator("summary").click();
  await section.scrollIntoViewIfNeeded();
  return section;
}
export async function closeCreateInspector(page: Page) {
  if (new URL(page.url()).pathname !== "/generate") return;
  await page.locator(".create-ready").waitFor({ state: "visible" });
  const toggle = page.getByRole("button", { name: "Inspector", exact: true });
  if (await toggle.getAttribute("aria-pressed") === "true") {
    await page.locator(".kit-inspector").getByRole("button", { name: "Close inspector", exact: true }).click();
  }
}
export async function createOutput(page: Page) {
  await closeCreateInspector(page);
  const dialog = page.getByRole("dialog", { name: "Output settings", exact: true });
  if (!await dialog.isVisible()) await page.getByRole("button", { name: /^Output settings/ }).click();
  return dialog;
}
export async function createKind(page: Page, value: "video" | "still") {
  const dialog = await createOutput(page);
  await pickSelect(page, /^output$/i, value === "video" ? /^video$/i : /^image$/i);
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
}
export async function createLook(page: Page) {
  const section = await createSection(page, "Look");
  if (!await section.locator(".pack-tile").count() && await section.getByRole("combobox", { name: "Look source", exact: true }).isEnabled()) await pickSelect(page, /^look source$/i, /^override for this take$/i);
  return section;
}
export async function createReview(page: Page) {
  await page.locator(".create-ready").waitFor({ state: "visible" });
  const output = page.getByRole("dialog", { name: "Output settings", exact: true });
  if (await output.isVisible()) await output.getByRole("button", { name: "Done", exact: true }).click();
  const pane = page.locator(".kit-inspector");
  const toggle = page.getByRole("button", { name: "Inspector", exact: true });
  if (await toggle.getAttribute("aria-pressed") !== "true") await toggle.click();
  await pane.getByRole("tab", { name: "Review", exact: true }).click();
  return pane;
}
export async function createTakeMenu(page: Page) {
  await closeCreateInspector(page);
  await page.getByRole("button", { name: "Take menu", exact: true }).click();
  return page.getByRole("dialog", { name: "Take menu", exact: true });
}
export async function confirmCreate(page: Page) {
  await page.getByRole("dialog", { name: "Confirm generation", exact: true }).getByRole("button", { name: "Let it rip", exact: true }).click();
}
