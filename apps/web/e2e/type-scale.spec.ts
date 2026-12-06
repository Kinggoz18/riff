import { seedEditorMedia } from "./editor-fixture";
import { seedCreateTakes } from "./create-fixture";
import { seedPlannerPictures } from "./planner-fixture";
import { expect, test, type Page } from "./test";

/**
 * Type scale: nothing above 28px, and past the heading and the
 * primary button label nothing larger than the 15px body. Each route is skipped until its
 * screen is rebuilt; the stage that rebuilds it removes it from PENDING.
 */
const MAX_TEXT_PX = 28;
const BODY_PX = 15;

const ROUTES = [
  "/",
  "/explore",
  "/generate",
  "/planner",
  "/editor",
  "/library",
  "/library/avatars",
  "/usage",
  "/settings/keys",
  "/settings/storage",
  "/settings/models",
  "/settings/quality",
  "/settings/budget",
  "/settings/advanced",
  "/guide",
  "/does-not-exist",
  "/onboarding?step=key",
] as const;

/** Routes whose screen is not rebuilt yet. Empty by stage 14. */
const PENDING = new Set<string>();

/** Recast keeps its screen (protected paths) and only gets the new shell. */
const EXEMPT: Record<string, string> = { "/recast": "Recast UI is protected; only the shell around it changes." };

async function oversize(page: Page): Promise<{ over28: string[]; large: string[] }> {
  return page.evaluate(({ max, body }) => {
    const over28: string[] = [];
    const large: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = (node.textContent ?? "").trim();
      const el = node.parentElement;
      if (!text || !el) continue;
      if (el.closest("script, style, noscript, svg, video, canvas, img, [aria-hidden='true'], .sr-only")) continue;
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") continue;
      const box = el.getBoundingClientRect();
      if (box.width < 1 || box.height < 1) continue;
      const size = parseFloat(style.fontSize);
      // A lone symbol on an icon button (+, minus, a menu mark) is a glyph, not text.
      if (text.length === 1 && el.closest("button, [role=button]")) continue;
      const label = `${size}px "${text.slice(0, 40)}"`;
      if (size > max + 0.5) over28.push(label);
      else if (size > body + 0.5) {
        const isHeading = el.closest("h1, .btn-primary") !== null;
        if (!isHeading) large.push(label);
      }
    }
    return { over28, large };
  }, { max: MAX_TEXT_PX, body: BODY_PX });
}

for (const route of ROUTES.filter(route => !process.env.RIFF_CHECK_ROUTES || process.env.RIFF_CHECK_ROUTES.split(",").includes(route))) {
  test(`type scale holds on ${route}`, async ({ page }) => {
    test.skip(PENDING.has(route), "Screen not rebuilt yet.");
    await page.request.put("/api/settings", {
      data: { onboarded: !route.startsWith("/onboarding"), storage: { kind: "local", localDir: "files" }, retentionDays: 14 },
    });
    if (route === "/generate") await seedCreateTakes(page);
    if (route === "/planner") await seedPlannerPictures(page, "type");
    if (route === "/editor") await seedEditorMedia(page);
    await page.goto(route);
    await expect(page.getByRole("heading").first()).toBeVisible({ timeout: 15_000 });
    await page.waitForFunction(() => document.querySelectorAll("main .skeleton").length === 0);
    const found = await oversize(page);
    expect(found.over28, `${route} has text above ${MAX_TEXT_PX}px`).toEqual([]);
    expect(found.large, `${route} has text above ${BODY_PX}px besides the heading and the primary button`).toEqual([]);
    const headings = await page.evaluate((px) => [...document.querySelectorAll("h1, h2, h3")].filter((h) => parseFloat(getComputedStyle(h).fontSize) > px + 0.5 && (h as HTMLElement).offsetParent !== null).length, BODY_PX);
    expect(headings, `${route} has more than one large heading`).toBeLessThanOrEqual(1);
  });
}

test("exempt routes are named with a reason", () => {
  expect(Object.keys(EXEMPT).every((key) => EXEMPT[key]!.length > 10)).toBe(true);
});
