import { expect, test, DEPLOYMENT_NAME, type Page } from "./test";
import { CATALOG, FEATURES, TOOLS, catalogById, catalogPageHref, type CatalogEntry } from "../../../packages/core/src/tools/catalog.js";
import { WORKS } from "../../../packages/core/src/tools/works.js";
import { shotDir, snap } from "./shot";

const dir = shotDir("explore");
// The online service leaves out the entries of the tools it leaves out (`deployment.ts`); the free app shows them all.
const LEFT_OUT_ONLINE = new Set(["recast-guided", "blocking", "extensions"]);
const shown = (row: CatalogEntry | null) => Boolean(row) && !(DEPLOYMENT_NAME === "online" && LEFT_OUT_ONLINE.has(row!.deploymentTool ?? ""));
const worksShown = WORKS.filter((work) => shown(catalogById(work.entry)));

async function onboard(page: Page) {
  await page.request.put("/api/settings", {
    data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 },
  });
}

test.beforeEach(async ({ page }) => {
  await onboard(page);
});

test("Explore shows the tools, then the works made in Riff, with nothing over any picture", async ({ page }, info) => {
  await page.goto("/explore");
  await expect(page.getByRole("heading", { name: "Explore", exact: true })).toBeAttached();
  const main = page.locator("main");
  await expect(main.locator(".kit-canvas-header")).toHaveCount(1);
  await expect(main.getByRole("tab")).toHaveCount(0);

  const tools = main.locator(".explore-tools-row > li");
  await expect(tools).toHaveCount(TOOLS.filter(shown).length);
  for (const tool of TOOLS.filter(shown)) {
    await expect(main.getByRole("link", { name: tool.name, exact: true }), `${tool.id} tool card`).toHaveAttribute("href", catalogPageHref(tool.id));
  }
  await expect(main.locator(".explore-tools-row .kit-card-meta p")).toHaveCount(0);
  // Every tool on the rail has its card here. Home, Explore, Assets and History are places, not tools.
  const places = ["/", "/explore", "/library", "/usage"];
  const rail = await page.locator(".rail-nav a").evaluateAll((links) => links.map((link) => link.getAttribute("href") ?? ""));
  if (info.project.name === "desktop") expect(rail).toContain("/planner");
  for (const href of rail.filter((path) => !places.includes(path))) expect(TOOLS.some((tool) => tool.href === href), `${href} is on the rail and has no tool card`).toBe(true);

  const works = main.getByRole("list", { name: "Works made in Riff" }).locator(":scope > li");
  await expect(works).toHaveCount(worksShown.length);
  for (const work of worksShown) await expect(main.getByRole("button", { name: work.title, exact: true }), work.id).toBeVisible();
  // A card is its picture and its title: no button, badge or text sits on the picture.
  await expect(main.locator(".kit-card-picture > :not(.kit-card-select, .explore-media), .kit-card-select > :not(.explore-media)")).toHaveCount(0);
  await expect.poll(async () => main.locator(".explore-works img").first().evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  await snap(page, dir, info, "explore");

  await page.goto("/?row=features");
  await expect(page).toHaveURL(/\/explore$/);
});

test("a work opens full screen: its prompt, the rest folded under Details, and one action", async ({ page }, info) => {
  const work = worksShown[0]!;
  await page.goto("/explore");
  await page.locator("main").getByRole("button", { name: work.title, exact: true }).click();
  const viewer = page.getByRole("dialog", { name: work.title });
  await expect(viewer).toBeVisible();
  await expect(viewer.getByText(work.prompt, { exact: true })).toBeVisible();
  const details = viewer.locator("details", { hasText: "Details" });
  await expect(details).not.toHaveAttribute("open");
  const model = details.locator("dl > div", { has: page.locator("dt", { hasText: /^Model$/ }) }).locator("dd");
  await expect(model).toBeHidden();
  await details.locator("summary").click();
  await expect(model).toBeVisible();
  // The online service names no provider, here as on every screen.
  if (DEPLOYMENT_NAME === "online") await expect(model).not.toHaveText(/\b(fal|replicate)\b|fal\.ai|fal-ai/i);
  await expect(viewer.locator(".btn-primary")).toHaveCount(1);
  await expect(viewer.getByRole("button", { name: "Try this", exact: true })).toBeVisible();
  await snap(page, dir, info, "work-viewer");
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);
});

test("a work's clip plays from the free app's own copy, with the media host out of reach", async ({ page }) => {
  test.skip(DEPLOYMENT_NAME === "online", "Riff Online streams the clips from the media host.");
  const hostRequests: string[] = [];
  await page.route("https://media.riffstudioai.com/**", (route) => { hostRequests.push(route.request().url()); return route.abort(); });
  const work = worksShown.find((row) => row.clip)!;
  await page.goto("/explore");
  await page.locator("main").getByRole("button", { name: work.title, exact: true }).click();
  const video = page.getByRole("dialog", { name: work.title }).locator("video");
  await expect(video).toHaveAttribute("src", `/explore/${work.clip!.file}`);
  await expect.poll(async () => video.evaluate((clip: HTMLVideoElement) => clip.currentTime), { timeout: 15_000 }).toBeGreaterThan(0);
  expect(hostRequests).toEqual([]);
});

test("Try this opens Create with the work's prompt filled in and starts nothing", async ({ page }) => {
  const work = worksShown.find((row) => row.try.create?.output === "video")!;
  const activity = async () => JSON.stringify(await (await page.request.get("/api/activity")).json());
  const before = await activity();
  await page.goto("/explore");
  await page.locator("main").getByRole("button", { name: work.title, exact: true }).click();
  await page.getByRole("dialog", { name: work.title }).getByRole("button", { name: "Try this", exact: true }).click();
  await expect(page).toHaveURL(/\/generate/);
  await expect(page.locator("#generate-prompt")).toHaveValue(work.prompt);
  expect(await activity()).toBe(before);
});

test("every tool and feature page: its name and line, one main action, its steps folded", async ({ page }, info) => {
  test.setTimeout(180_000);
  await page.goto("/explore");
  await page.evaluate(() => localStorage.clear());
  for (const entry of CATALOG.filter(shown)) {
    const res = await page.goto(catalogPageHref(entry.id));
    expect(res?.ok(), `${entry.id} page`).toBeTruthy();
    const main = page.locator("main");
    await expect(main.getByRole("heading", { level: 1, name: entry.name, exact: true })).toBeVisible();
    await expect(main.getByText(entry.what)).toBeVisible();
    const primary = main.locator(".btn-primary");
    if (entry.status === "coming") await expect(primary).toHaveCount(0);
    else {
      await expect(primary).toHaveCount(1);
      await expect(primary).toHaveText(/^Open /);
      const dest = await page.request.get((await primary.getAttribute("href")) ?? "");
      expect(dest.ok(), `${entry.id} launcher`).toBeTruthy();
    }
    // Folded until the person opens it; like every folding section, it then stays as they left it, so it is folded again here.
    const how = main.locator("details", { hasText: "How it works" });
    await expect(how, `${entry.id} steps start folded`).not.toHaveAttribute("open");
    const kept = () => page.evaluate(() => localStorage.getItem("riff.sections.explore.How it works"));
    await how.locator("summary").click();
    await expect(how.getByText(entry.how[0], { exact: true })).toBeVisible();
    await expect(how.getByRole("link", { name: "Read the guide" })).toHaveAttribute("href", `/guide/${entry.guide}`);
    await expect.poll(kept, `${entry.id} remembers the steps open`).toBe("1");
    await how.locator("summary").click();
    await expect.poll(kept, `${entry.id} remembers the steps folded`).toBe("0");
    await expect(how, `${entry.id} steps fold again`).not.toHaveAttribute("open");
    if (entry.kind === "tool" && FEATURES.some((feature) => feature.usedIn.includes(entry.id) && shown(feature))) {
      await expect(main.locator("details", { hasText: `What's in ${entry.name}` })).not.toHaveAttribute("open");
    }
    if (entry.id === "video") await snap(page, dir, info, "tool-video");
    if (entry.id === "cameras") await snap(page, dir, info, "feature-cameras");
  }
  await page.goto("/tools/cameras");
  await expect(page).toHaveURL(/\/features\/cameras/);
  await page.goto("/tools/still");
  await expect(page).toHaveURL(/\/tools\/image/);
});
