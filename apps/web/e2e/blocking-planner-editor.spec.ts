import { expect, test, type Page } from "./test";
import { plannerSetup } from "./planner-fixture";
import { openEditorControls, openShotSection, shotDir, snap } from "./shot";

const dir = shotDir("blocking-planner-editor");

const SCENE = {
  version: 1, aspect: "16:9", fps: 24, durationSec: 4,
  subjects: [{ id: "s1", label: "Courier", shape: "capsule", size: [0.5, 1.7, 0.5], color: "#ff3366", keys: [{ t: 0, pos: [-2, 0.85, 0], yaw: 0 }, { t: 4, pos: [2, 0.85, 0], yaw: 0 }] }],
  camera: { lens: 35, ease: "smooth", keys: [{ t: 0, pos: [0, 1.6, 8], target: [0, 1, 0] }, { t: 4, pos: [0, 1.6, 5], target: [0, 1, 0] }] },
  cuts: [], notes: "A courier crosses the frame.",
};

// These specs author a shot in the shared project. Leave it empty so the next spec opens Planner on a fresh Script.
test.afterEach(async ({ page }) => { await page.request.post("/api/planner", { data: { action: "reset" } }); });

async function oneShot(page: Page) {
  await plannerSetup(page);
  await page.request.post("/api/planner", { data: { action: "reset" } });
  const made = await page.request.post("/api/planner", { data: { action: "add-shot", patch: { prompt: "A courier crosses the street at dusk.", durationSec: 4 } } });
  expect(made.ok()).toBe(true);
  return (await made.json()) as { id: string };
}
async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
}

test("a Planner shot keeps its blocking on the shot, and the shot length follows the scene", async ({ page }, info) => {
  const shot = await oneShot(page);
  await page.goto("/planner?view=board");
  await page.getByRole("button", { name: /^Shot 1:/ }).click();
  const inspector = page.locator(".kit-inspector");
  await openShotSection(page, "Blocking");
  const section = inspector.locator("details.kit-inspector-section").filter({ has: page.locator("summary > .label", { hasText: /^Blocking$/ }) });
  await expect(section).toContainText("Off");
  const switcher = section.locator("[data-blocking-switch]");
  await switcher.getByRole("button", { name: /Block the shot$/ }).click();
  await section.getByRole("button", { name: "Draft the layout now", exact: true }).click();
  await expect(section.locator("[data-blocking-summary]").first()).toContainText(/4 s · 16:9 · 1 stand-in/, { timeout: 60_000 });
  const scene = section.locator("details.kit-inspector-section").filter({ has: page.locator("summary > .label", { hasText: /^Scene$/ }) });
  await scene.locator("summary").click();
  await scene.getByRole("spinbutton", { name: "Length in seconds" }).fill("5");
  await expect(section.locator("[data-blocking-summary]").first()).toContainText(/^5 s/);
  await noOverflow(page);
  await snap(page, dir, info, "planner-shot-layout");
  await expect.poll(async () => {
    const state = await (await page.request.get("/api/planner")).json() as { shots: Array<{ id: string; durationSec: number; spec?: { blocking?: string; scene?: { durationSec: number } } }> };
    const row = state.shots.find((s) => s.id === shot.id);
    return [row?.spec?.blocking, row?.spec?.scene?.durationSec, row?.durationSec];
  }).toEqual(["model", 5, 5]);
  await page.reload();
  await page.getByRole("button", { name: /^Shot 1:/ }).click();
  await openShotSection(page, "Blocking");
  await expect(inspector.locator("[data-blocking-summary]").first()).toContainText(/5 s · 16:9/);
});

test("a Planner shot on Model drafts it can draft its layout before rendering, with the price shown", async ({ page }) => {
  const shot = await oneShot(page);
  await page.request.post("/api/planner", { data: { action: "patch-shot", shotId: shot.id, patch: { spec: { blocking: "model" } } } });
  await page.goto("/planner?view=board");
  await page.getByRole("button", { name: /^Shot 1:/ }).click();
  await openShotSection(page, "Blocking");
  const section = page.locator(".kit-inspector details.kit-inspector-section").filter({ has: page.locator("summary > .label", { hasText: /^Blocking$/ }) });
  await expect(section).toContainText(/rendering drafts the layout/i);
  await expect(section.locator("[data-price-line]").first()).toBeVisible();
  await section.getByRole("button", { name: "Draft the layout now", exact: true }).click();
  await expect(section.locator("[data-blocking-summary]").first()).toContainText(/1 stand-in/, { timeout: 60_000 });
  await expect.poll(async () => {
    const state = await (await page.request.get("/api/planner")).json() as { shots: Array<{ id: string; spec?: { blocking?: string; scene?: unknown } }> };
    const row = state.shots.find((s) => s.id === shot.id);
    return [row?.spec?.blocking, Boolean(row?.spec?.scene)];
  }).toEqual(["model", true]);
});

test("a blocked Planner shot renders as a layout take", async ({ page }) => {
  test.setTimeout(180_000);
  const shot = await oneShot(page);
  const patched = await page.request.post("/api/planner", { data: { action: "patch-shot", shotId: shot.id, patch: { spec: { blocking: "manual", scene: SCENE } } } });
  expect(patched.ok()).toBe(true);
  const group = `group_plblk_${Date.now()}`;
  const res = await page.request.post("/api/planner", { data: { action: "render", groupId: group } });
  expect(res.ok(), await res.text()).toBe(true);
  let payload: { model?: string; layout?: { sceneSpec: { subjects: Array<{ label: string }> } }; routed?: { rule: number } } | undefined;
  await expect.poll(async () => {
    const jobs = await (await page.request.get(`/api/jobs?groupId=${group}`)).json() as { items: Array<{ kind: string; status: string; payload: typeof payload }> };
    const row = jobs.items.find((j) => j.kind === "video");
    payload = row?.payload;
    return row?.status;
  }, { timeout: 150_000, intervals: [1500] }).toBe("succeeded");
  expect(payload?.model).toContain("3d-to-video");
  expect(payload?.routed?.rule).toBe(8);
  expect(payload?.layout?.sceneSpec.subjects[0]?.label).toBe("Courier");
});

test("blocking on with no scene is refused with a reason before spend", async ({ page }) => {
  const shot = await oneShot(page);
  await page.request.post("/api/planner", { data: { action: "patch-shot", shotId: shot.id, patch: { spec: { blocking: "model" } } } });
  const res = await page.request.post("/api/planner", { data: { action: "render", groupId: `group_nos_${Date.now()}` } });
  expect(res.ok()).toBe(false);
  expect(await res.text()).toMatch(/Draft the layout for this shot first/);
});

test("the Editor Fix section offers blocking for the selected clip and saves it on the shot", async ({ page }) => {
  const shot = await oneShot(page);
  await page.goto(`/editor?shot=${shot.id}`);
  await openEditorControls(page, "Generation");
  const switcher = page.locator("[data-blocking-switch]").first();
  await expect(switcher.getByRole("button", { name: /Block the shot$/ })).toHaveAttribute("aria-pressed", "false");
  await switcher.getByRole("button", { name: /Block the shot$/ }).click();
  await page.getByRole("button", { name: "Draft the layout now", exact: true }).click();
  await expect(page.locator("[data-blocking-summary]").first()).toContainText(/4 s · /, { timeout: 60_000 });
  await expect.poll(async () => {
    const state = await (await page.request.get("/api/planner")).json() as { shots: Array<{ id: string; spec?: { blocking?: string } }> };
    return state.shots.find((s) => s.id === shot.id)?.spec?.blocking;
  }).toBe("model");
  await noOverflow(page);
});
