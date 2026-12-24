import AxeBuilder from "@axe-core/playwright";
import { seedAssetWorkspace } from "./assets-fixture";
import { plannerSetup, plannerState, seedPlan } from "./planner-fixture";
import { shotDir, snap } from "./shot";
import { expect, test, type Page } from "./test";

const dir = shotDir("assets-projects");
test.setTimeout(240_000);
const axe = async (page: Page) => (await new AxeBuilder({ page }).include("main").withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze()).violations;

test("Assets holds a film in one card, its files by shot, and everything else below", async ({ page }, info) => {
  await plannerSetup(page); await seedPlan(page, "[plan] A paper boat crosses a rainy city.");
  const post = async (data: Record<string, unknown>) => { const got = await page.request.post("/api/planner", { data }); expect(got.ok(), await got.text()).toBe(true); };
  type State = { project: { id: string; title: string }; shots: Array<{ id: string; startImageAssetId: string | null; latestGenerationId: string | null }>; jobs: Array<{ status: string }> };
  const state = () => plannerState(page) as Promise<State>;
  const quiet = async () => expect.poll(async () => (await state()).jobs.filter(job => ["queued", "running"].includes(job.status)).length, { timeout: 120_000 }).toBe(0);
  const { project } = await state();
  await post({ action: "missing-pictures", projectId: project.id, groupId: "files" });
  await expect.poll(async () => (await state()).shots[0]!.startImageAssetId, { timeout: 120_000 }).toBeTruthy(); await quiet();
  await post({ action: "render", projectId: project.id, scope: { kind: "all" }, groupId: "files" });
  await expect.poll(async () => (await state()).shots.every(shot => shot.latestGenerationId), { timeout: 120_000 }).toBe(true); await quiet();
  // A second take of the first shot: two drafts in one card.
  const first = (await state()).shots[0]!; await post({ action: "reshoot", projectId: project.id, shotId: first.id, groupId: "files" });
  await expect.poll(async () => (await state()).shots[0]!.latestGenerationId, { timeout: 120_000 }).not.toBe(first.latestGenerationId); await quiet();
  await seedAssetWorkspace(page);

  await page.goto("/library");
  const card = page.getByRole("link", { name: new RegExp(`^${project.title}`) }); await expect(card).toBeVisible();
  await expect(page.getByRole("heading", { name: /^Not in a project/ })).toBeVisible();
  // The film's files are in its card, not loose below it.
  const loose = page.getByRole("list", { name: "Assets", exact: true }); await expect(loose.getByText("Stage rehearsal")).toBeVisible();
  const held = (await (await page.request.get(`/api/library/projects/${project.id}`)).json()) as { items: Array<{ id: string; place: { part: string; shotId: string | null } }>; inUse: string[] };
  expect(held.items.length).toBeGreaterThan(3);
  const below = (await (await page.request.get("/api/library/collection?filter=all")).json()) as { items: Array<{ id: string }> };
  expect(below.items.filter(row => held.items.some(item => item.id === row.id))).toEqual([]);
  expect(await axe(page)).toEqual([]); await snap(page, dir, info, "home");

  await card.click(); await expect(page).toHaveURL(new RegExp(`project=${project.id}`));
  const shot = page.getByRole("button", { name: /^Shot 1, \d+ items$/ }); await expect(shot).toHaveAttribute("aria-expanded", "false");
  await snap(page, dir, info, "project"); await shot.click(); await expect(shot).toHaveAttribute("aria-expanded", "true");
  const open = page.locator(".asset-open"); await expect(open.getByText("Draft 2")).toBeVisible(); await expect(open.getByText("Draft 1")).toBeVisible();
  await expect(open.getByText("In the film")).toHaveCount(1); await expect(open.getByText("In use", { exact: true })).toHaveCount(1);
  // The open shot stands under its card's row, inside the page.
  const [cardBox, openBox] = [(await shot.boundingBox())!, (await open.boundingBox())!]; expect(openBox.y).toBeGreaterThan(cardBox.y + cardBox.height); expect(openBox.x + openBox.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await open.scrollIntoViewIfNeeded(); expect(await axe(page)).toEqual([]); await snap(page, dir, info, "shot-open");
  // A file in it is selected as anywhere in Assets, and its link opens the same shot.
  await open.getByRole("button", { name: "Shot 1, draft clip" }).first().click(); await expect(page).toHaveURL(/id=ast_/); await expect(page.locator(".asset-details")).toBeVisible();
  await snap(page, dir, info, "file-selected"); await page.reload(); await expect(open.getByText("Draft 2")).toBeVisible();

  await page.goto(`/library?filter=all&project=${project.id}`);
  await page.getByRole("tab", { name: "Start pictures" }).locator("visible=true").click();
  await expect(page.getByRole("list", { name: "Assets", exact: true }).getByRole("listitem")).toHaveCount(held.items.filter(row => row.place.part === "start").length);
  await snap(page, dir, info, "start-pictures");
  await page.getByRole("link", { name: "Back to Assets" }).click(); await expect(card).toBeVisible();
  // Someone else's project, or none, says so.
  expect((await page.request.get("/api/library/projects/prj_missing")).status()).toBe(404);
});
