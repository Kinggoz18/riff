import { expect, test, type Page } from "@playwright/test";
import { closeInspector, openShotSection, shotDir, snap } from "./shot";
import { plannerState, seedPlannerPictures } from "./planner-fixture";

const dir = shotDir("planner-looks");
const DARK = "Arms and chest swollen huge and round, the skin dark and glossy", WHITE = "Chalk white from his hair to his sandals, white steam off his shoulders", GOLD = "In a cloak of gold fire, a red ring glowing on his chest";
type Row = { label: string; changed?: string; turns?: string };
const looks = async (page: Page) => ((await plannerState(page)).shots as Array<{ spec: { subjects: Row[] } }>).map(shot => Object.fromEntries(shot.spec.subjects.map(row => [row.label, [row.changed ?? null, row.turns ?? null]])));

test("a shot's Cast says who looks different, and changes it for the shots that carry on too", async ({ page }, info) => {
  await seedPlannerPictures(page, "looks"); const state = await plannerState(page), shots = state.shots as Array<{ id: string; startImageAssetId: string }>;
  const url = `/api/projects/${state.project.id}/memory`, now = await (await page.request.get(url)).json();
  const member = (id: string, name: string, kind: string, asset: string) => ({ id, name, kind, pin: "named", description: "", references: [{ source: { type: "asset", id: asset }, role: "identity", strength: 1, character: name }] });
  expect((await page.request.put(url, { data: { revision: now.memory.revision, cast: [member("c_a", "Sora", "person", shots[0]!.startImageAssetId), member("c_b", "Bram", "person", shots[1]!.startImageAssetId), member("c_c", "Lamp", "product", shots[2]!.startImageAssetId)] } })).ok()).toBe(true);
  const say = async (i: number, prompt: string, bram: object, more: object = {}) => expect((await page.request.post("/api/planner", { data: { action: "patch-shot", shotId: shots[i]!.id, patch: { prompt, spec: { subjects: [{ castId: "c_a", label: "Sora", action: "" }, { castId: "c_b", label: "Bram", action: "", ...bram }, { castId: "c_c", label: "Lamp", action: "" }], beats: [], camera: { motion: "static" }, durationSec: 4, aspect: "16:9", userText: "" }, ...more } } })).ok()).toBe(true);
  await say(0, "Bram and Sora trade blows.", {}); await say(1, "Bram bounces out of the pines.", { changed: DARK, turns: WHITE }); await say(2, "Bram runs up the empty air.", { changed: WHITE }, { cut: "continue", startImageAssetId: null, startFrom: "previous" });
  await page.goto("/planner?view=board");
  const panel = page.locator(".kit-inspector"), cast = panel.locator("details.kit-inspector-section").filter({ has: page.locator("summary > .label", { hasText: /^Cast$/ }) }), row = (name: string) => cast.getByRole("button", { name: new RegExp(`^${name}:`) });
  const open = async (n: number) => { await closeInspector(page); await page.getByRole("button", { name: new RegExp(`^Shot ${n}:`) }).click(); await openShotSection(page, "Cast"); await expect(panel.locator("> header")).toContainText(`Shot 0${n}`); };
  const said = (index: number, name: string) => expect.poll(async () => (await looks(page))[index]![name]);

  await open(2);
  // One word a person, none for a product, and nothing else until one is pressed.
  await expect(row("Sora")).toHaveText(/Usual look/); await expect(row("Bram")).toHaveText(/Different/); await expect(row("Lamp")).toHaveCount(0); await expect(cast.locator("textarea")).toHaveCount(0);
  await row("Bram").click(); await expect(cast.getByLabel("At the start")).toHaveValue(DARK); await expect(cast.getByLabel("By the end")).toHaveValue(WHITE); await cast.scrollIntoViewIfNeeded(); await snap(page, dir, info, "changes", false);
  // What he turns into here is how he starts the shot that carries on.
  await cast.getByLabel("By the end").fill(GOLD); await cast.getByLabel("By the end").blur(); await said(1, "Bram").toEqual([DARK, GOLD]); await said(2, "Bram").toEqual([GOLD, null]);
  // One person is open at a time. An empty box is the usual look, and Undo brings back what was there.
  await row("Sora").click(); await expect(cast.locator("textarea")).toHaveCount(1); await snap(page, dir, info, "usual", false);
  await cast.getByLabel("How they look in this shot").fill("  Soaked, in a torn grey coat "); await cast.getByLabel("How they look in this shot").blur(); await expect(row("Sora")).toHaveText(/Different/); await said(1, "Sora").toEqual(["Soaked, in a torn grey coat", null]);
  await cast.getByRole("button", { name: "Back to usual look", exact: true }).click(); await expect(row("Sora")).toHaveText(/Usual look/); await said(1, "Sora").toEqual([null, null]);
  // On a phone the shot's settings are a panel over everything: the offer goes in with it, and stands outside again once it is closed.
  const undo = page.getByRole("button", { name: "Undo", exact: true }); if (info.project.name === "mobile") { await expect(page.locator("dialog[open]").getByRole("button", { name: "Undo", exact: true })).toBeVisible(); await page.locator(".undo-toast").evaluate(async toast => { await Promise.all(toast.getAnimations().map(row => row.finished)); }); await snap(page, dir, info, "undo", false); }
  await undo.click(); await said(1, "Sora").toEqual(["Soaked, in a torn grey coat", null]); await said(1, "Bram").toEqual([DARK, GOLD]); await said(2, "Sora").toEqual(["Soaked, in a torn grey coat", null]);
  // Words written again from nothing, saved as they are typed, take no look with them.
  const prompt = page.getByLabel("Shot prompt", { exact: true }); if (!await prompt.isVisible()) await openShotSection(page, "Prompt");
  await prompt.fill(""); await expect.poll(async () => (await plannerState(page)).shots[1].prompt).toBe(""); await prompt.fill("Bram comes out swinging."); await prompt.blur(); await expect.poll(async () => (await plannerState(page)).shots[1].prompt).toBe("Bram comes out swinging."); await said(1, "Bram").toEqual([DARK, GOLD]);

  await open(3); await row("Bram").click(); await expect(cast).toContainText(`Starts as shot 2 left them: ${GOLD}.`); await expect(cast.locator("textarea")).toHaveCount(0); await cast.scrollIntoViewIfNeeded(); await snap(page, dir, info, "carries-on", false);
  await cast.getByRole("button", { name: "Add a change partway", exact: true }).click(); await cast.getByLabel("By the end").fill(WHITE); await cast.getByLabel("By the end").blur(); await said(2, "Bram").toEqual([GOLD, WHITE]);
  // A closed Cast says it too, and the panel never runs wider than the screen.
  await cast.locator("> summary").click(); await expect(cast.locator("> summary")).toContainText("Sora and Bram look different"); await snap(page, dir, info, "closed", false);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});
