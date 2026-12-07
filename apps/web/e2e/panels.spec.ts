import { expect, test, type Page } from "./test";
import { studioClipBytes } from "./create-fixture";
import { openEditorControls, shotDir, snap } from "./shot";

const dir = shotDir("panels");

// A clip name far longer than any panel, as a generated clip's prompt often is.
const LONG_NAME = "Wren sprints along the roof edge and leaps across the gap to the next building while the whale's tail rises out of the flooded street";

async function seedLongClip(page: Page) {
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 } });
  const made = await page.request.post("/api/planner", { data: { action: "create-project" } });
  expect(made.ok(), await made.text()).toBe(true);
  const { id } = await made.json() as { id: string };
  const upload = await page.request.post("/api/uploads", { timeout: 30_000, multipart: { file: { name: "long.mp4", mimeType: "video/mp4", buffer: studioClipBytes("apps/web/public/styles/realistic.webp") } } });
  expect(upload.ok(), await upload.text()).toBe(true);
  const { assetId } = await upload.json() as { assetId: string };
  const added = await page.request.post("/api/editor", { data: { action: "add-clip", projectId: id, assetId, name: LONG_NAME } });
  expect(added.ok(), await added.text()).toBe(true);
  await page.addInitScript(projectId => sessionStorage.setItem("riff.project", projectId), id);
}

/**
 * Every box on the page that cuts off what overflows it, yet holds content wider than itself: a field, a hint or a name that
 * runs past its panel's edge. A box that cuts on purpose with an ellipsis, a horizontal scroller and the screen-reader-only
 * text that is meant to be one pixel wide are not faults.
 */
function cutOff(page: Page) {
  return page.evaluate(() => {
    const found: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>("main *, aside *, dialog *")) {
      const style = getComputedStyle(el);
      if (!["hidden", "clip"].includes(style.overflowX) || style.textOverflow === "ellipsis" || el.clientWidth <= 1) continue;
      if (el.scrollWidth > el.clientWidth + 1) found.push(`${el.tagName.toLowerCase()}.${String(el.className).split(" ").slice(0, 2).join(".")} ${el.scrollWidth} > ${el.clientWidth}`);
    }
    return found;
  });
}

const SCREENS: Array<{ path: string; open?: (page: Page) => Promise<void> }> = [
  { path: "/editor", open: page => openEditorControls(page, "Tracks") },
  { path: "/generate" },
  { path: "/recast" },
  { path: "/library" },
  { path: "/settings/keys" },
  { path: "/settings/models" },
  { path: "/planner" },
];

for (const width of [1280, 1440, 375]) {
  test(`at ${width} px nothing inside a panel runs past its edge`, async ({ page }, info) => {
    test.setTimeout(180_000);
    await seedLongClip(page);
    await page.setViewportSize({ width, height: width < 600 ? 812 : 900 });
    for (const screen of SCREENS) {
      await page.goto(screen.path);
      await expect(page.locator("main")).toBeVisible({ timeout: 60_000 });
      await screen.open?.(page);
      await page.waitForTimeout(300);
      expect(await cutOff(page), `${screen.path} at ${width} px`).toEqual([]);
    }
    await page.goto("/editor");
    await openEditorControls(page, "Tracks");
    await snap(page, dir, info, `editor-sound-${width}`, false);
  });
}
