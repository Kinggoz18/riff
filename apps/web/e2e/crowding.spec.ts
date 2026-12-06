import { seedEditorMedia } from "./editor-fixture";
import { seedAssetReference } from "./assets-fixture";
import { seedCreateDraft, seedCreateTakes } from "./create-fixture";
import { seedHomeProjects } from "./home-fixture";
import { expect, test, type Page } from "./test";
import { FEATURES, TOOLS, catalogPageHref } from "../../../packages/core/src/tools/catalog.js";
import { seedPlannerPictures } from "./planner-fixture";
import { shotDir, snap } from "./shot";

const dir = shotDir("crowding");

const MAX_CONTROLS = 6;
const MAX_SCREENS = 2;

/** Short list. A route may exceed the crowding limits only with a one-line reason here. */
const EXCEPTIONS: Array<{ match: string | RegExp; reason: string }> = [
  { match: "/library?new=1", reason: "New reference collects name, kind, notes, and images." },
  { match: /^\/onboarding/, reason: "Onboarding is the install wizard with its own three steps." },
  { match: "/recast?story=disk", reason: "Local disk shows the storage setup card." },
  { match: "/recast", reason: "Recast inspector holds guide, cast, audio, and quality." },
];

const ROUTES = [
  "/",
  "/explore",
  "/explore?row=features",
  ...TOOLS.map((row) => catalogPageHref(row.id)),
  ...FEATURES.map((row) => catalogPageHref(row.id)),
  "/guide/explore",
  "/generate",
  "/generate?section=look",
  "/generate?section=motion",
  "/generate?section=review",
  "/generate?output=still",
  "/generate?output=still&section=look",
  "/generate?output=still&section=motion",
  "/generate?mode=style",
  "/generate?mode=style&section=look",
  "/planner",
  "/planner?view=board",
  "/planner?view=board&panel=shot",
  "/planner?view=board&panel=shot&edit=picture",
  "/planner?view=board&panel=sets",
  "/planner?view=board&panel=story",
  "/planner?view=board&pictures=1",
  "/planner?view=watch",
  "/editor",
  "/editor?review=side",
  "/recast",
  "/recast?story=disk",
  "/guide/recast",
  "/usage",
  "/usage?range=7",
  "/usage?range=all",
  "/guide/planner",
  "/guide/editor",
  "/guide/usage",
  "/library",
  "/library?new=1",
  "/settings/extensions",
  "/settings/extensions?section=themes",
  "/settings/extensions?section=tools",
  "/settings/extensions?section=connect",
  "/library/avatars",
  "/library/avatars?new=1",
  "/library/avatars?new=1&step=style",
  "/library/avatars?new=1&step=body",
  "/library/avatars?new=1&step=features",
  "/library/avatars?new=1&step=review",
  "/settings/keys",
  "/settings/storage",
  "/settings/models",
  "/settings/quality",
  "/settings/budget",
  "/settings/advanced",
  "/guide",
  "/guide/generate",
  "/guide/cameras",
  "/guide/library",
  "/guide/styles",
  "/guide/motion",
  "/guide/spending",
  "/guide/pricing",
  "/guide/quality",
  "/guide/troubleshooting",
  "/guide/models",
  "/onboarding?step=key",
  "/onboarding?step=storage",
  "/onboarding?step=models",
];

function exceptionFor(path: string): string | undefined {
  return EXCEPTIONS.find((row) => (typeof row.match === "string" ? row.match === path : row.match.test(path)))?.reason;
}

function stem(path: string): string {
  return path.replace(/^\//, "").replace(/[/?=&]/g, "-") || "root";
}

async function prepare(page: Page, path: string) {
  const onboarded = !path.startsWith("/onboarding");
  await page.request.put("/api/settings", {
    data: {
      onboarded,
      storage: { kind: "local", localDir: "files" },
      retentionDays: 14,
    },
  });
  if (!onboarded) return;
  const refs = await page.request.get("/api/library/references");
  const refData = (await refs.json()) as { items?: Array<{ id: string }> };
  for (const row of refData.items ?? []) {
    await page.request.delete(`/api/library/references/${row.id}`);
  }
  const avatars = await page.request.get("/api/library/avatars");
  const avatarData = (await avatars.json()) as { items?: Array<{ id: string }> };
  for (const row of avatarData.items ?? []) {
    await page.request.delete(`/api/library/avatars/${row.id}`);
  }
  const generated = await page.request.get("/api/library/generated?limit=200");
  const generatedData = (await generated.json()) as { items?: Array<{ id: string }> };
  for (const row of generatedData.items ?? []) {
    await page.request.delete(`/api/library/generated/${row.id}`);
  }
  await page.request.post("/api/planner", { data: { action: "reset" } });
  if (path.startsWith("/generate")) {
    await page.unroute("**/api/jobs?*");
    await seedCreateTakes(page);
  }
  if (path.startsWith("/planner")) await seedPlannerPictures(page, "crowding");
  if (path === "/editor") await seedEditorMedia(page);
  if (path === "/") await seedHomeProjects(page);
  if (path === "/library") await seedAssetReference(page, "Crowding fixture");
  if (path.startsWith("/usage")) {
    const got = await page.request.get("/api/history?range=all");
    const history = await got.json() as { items?: Array<{ preview?: unknown }> };
    if (!history.items?.some(row => row.preview)) await seedCreateDraft(page);
  }
}

async function countSectionControls(page: Page): Promise<Array<{ index: number; count: number }>> {
  return page.evaluate(() => {
    const sections = [...document.querySelectorAll("[data-page-section]")];
    return sections.map((el, index) => {
      const skip = (node: Element) => Boolean(node.closest("[role=tablist], [role=radiogroup], .camera-scroller, ul, ol, [aria-hidden='true']"));
      const nodes = [...el.querySelectorAll("input, textarea, select, [role=combobox], button")];
      let count = 0;
      for (const node of nodes) {
        if (node.matches("input[type=hidden], input[type=file], .sr-only")) continue;
        if (node.getAttribute("aria-hidden") === "true" || !node.checkVisibility()) continue;
        const style = getComputedStyle(node);
        if (style.display === "none" || style.visibility === "hidden") continue;
        const box = node.getBoundingClientRect();
        if (box.width < 1 || box.height < 1) continue;
        if (skip(node)) continue;
        count += 1;
      }
      count += [...el.querySelectorAll("[role=tablist]")].filter(node => node.checkVisibility()).length;
      count += [...el.querySelectorAll("[role=radiogroup]")].filter(node => node.checkVisibility()).length;
      count += [...el.querySelectorAll(".camera-scroller")].filter(node => node.checkVisibility()).length;
      return { index, count };
    });
  });
}

test("pages stay split and uncrowded", async ({ page }, info) => {
  test.setTimeout(240_000);
  for (const path of ROUTES.filter(path => !process.env.RIFF_CHECK_ROUTES || process.env.RIFF_CHECK_ROUTES.split(",").includes(path))) {
    const reason = exceptionFor(path);
    await prepare(page, path);
    await page.goto(path);
    await expect(page.getByRole("heading").first(), path).toBeVisible({ timeout: 15_000 });
    await page.waitForFunction(() => document.querySelectorAll("main .skeleton").length === 0);

    if (!reason) {
      const sectionCount = await page.locator("[data-page-section]").count();
      expect(sectionCount, `${path} is missing PageLayout sections`).toBeGreaterThan(0);
      const counts = await countSectionControls(page);
      for (const row of counts) {
        expect(row.count, `${path} section ${row.index} has ${row.count} controls (max ${MAX_CONTROLS})`).toBeLessThanOrEqual(MAX_CONTROLS);
      }
      const screens = await page.evaluate(() => document.documentElement.scrollHeight / window.innerHeight);
      const splits = await page.locator("[data-page-split]").count();
      if (screens > MAX_SCREENS) {
        expect(splits, `${path} scrolls ${screens.toFixed(2)} screens without a step, tab, or sub-route split`).toBeGreaterThan(0);
      }
    }

    await snap(page, dir, info, stem(path));
  }
});

/**
 * Screen density: about 12 interactive controls on screen outside the inspector at 1440.
 * Each route is skipped while its screen is not rebuilt; remove it from PENDING_DENSITY then.
 */
const MAX_SCREEN_CONTROLS = 12;
const DENSITY_ROUTES = ["/", "/generate", "/planner", "/editor", "/library", "/library/avatars", "/usage", "/settings/keys", "/guide", "/explore"];
const PENDING_DENSITY = new Set<string>();

for (const route of DENSITY_ROUTES.filter(route => !process.env.RIFF_CHECK_ROUTES || process.env.RIFF_CHECK_ROUTES.split(",").includes(route))) {
  test(`control count holds on ${route}`, async ({ page }) => {
    test.skip(PENDING_DENSITY.has(route), "Screen not rebuilt yet.");
    await prepare(page, route);
    await page.goto(route);
    await expect(page.getByRole("heading").first()).toBeVisible({ timeout: 15_000 });
    await page.waitForFunction(() => document.querySelectorAll("main .skeleton").length === 0);
    const count = await page.evaluate(() => {
      const outside = (el: Element) => !el.closest("[data-pane='inspector'], [aria-hidden='true'], .sr-only, .explore-recent, .kit-card, .history-row, .plan-script-document, .plan-linked-shots, .timeline-track, nav[aria-label='Guide'], nav[aria-label='On this page']");
      // Controls in the page itself: the top bar and rail are the same on every screen, and media tiles are not counted.
      return [...document.querySelectorAll("main button, main a[href], main input, main textarea, main select, main [role=combobox]")].filter((el) => {
        if (!outside(el) || el.matches("input[type=hidden], input[type=file]")) return false;
        const box = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        if (box.width < 1 || box.height < 1 || style.display === "none" || style.visibility === "hidden") return false;
        return box.top < window.innerHeight && box.bottom > 0;
      }).length;
    });
    // Editor's binding toolbar and header prescribe 13 actions. Play and + Track bring that to 15.
    const maximum = route === "/editor" ? 15 : MAX_SCREEN_CONTROLS;
    expect(count, `${route} shows ${count} controls (max ${maximum})`).toBeLessThanOrEqual(maximum);
  });
}
