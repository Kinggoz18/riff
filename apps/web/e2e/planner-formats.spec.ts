import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "./test";
import { plannerSetup, plannerState, seedPlan } from "./planner-fixture";
import { closePlanOptions, openPlanOptions, shotDir, snap } from "./shot";
const dir = shotDir("planner-formats");
test.setTimeout(240_000);

type Cast = { id: string; name: string; description: string; kind: string; references: unknown[]; voiceId?: string };
const castOf = async (page: Page): Promise<Cast[]> => (await plannerState(page)).project.world.memory?.cast ?? [];

test("a format shows only what it asks for, and a product format waits for its product", async ({ page }, info) => {
  await plannerSetup(page); await page.goto("/planner");
  const plansBefore = (await plannerState(page)).jobs.filter((job: { kind: string }) => job.kind === "plan").length;
  await page.getByLabel("Brief or script", { exact: true }).fill("A cold brew ad for busy mornings.");
  await openPlanOptions(page);
  const options = page.getByRole("dialog", { name: "Plan options", exact: true });
  const chips = options.getByRole("group", { name: "Format" }).getByRole("button");
  await expect(chips).toHaveText(["UGC ad", "Influencer", "Explainer", "Music video", "Product demo", "Short story"]);
  await options.getByRole("button", { name: "UGC ad", exact: true }).click();
  const product = options.locator('[data-format-input="product"]');
  await expect(product).toContainText("Product");
  await expect(product).toContainText("Needed");
  await expect(product.getByRole("button", { name: "Product Add picture" })).toBeVisible();
  await expect(options.locator('[data-format-input="music"]')).toContainText("Music");
  // How the film speaks is not a choice: it follows the video model, one route for the whole film.
  await expect(options.getByRole("combobox", { name: "Voices" })).toHaveCount(0);
  // Captions are off until the person turns them on, in every format; the end card is optional and saved when the field is left.
  const captions = options.getByRole("checkbox", { name: /^Captions/ });
  await expect(captions).not.toBeChecked();
  const endCard = options.getByLabel("End card", { exact: true });
  await endCard.fill("Get yours today");
  await endCard.press("Tab");
  await expect(endCard).not.toBeFocused();
  await expect.poll(async () => (await plannerState(page)).sound?.endCard).toBe("Get yours today");
  await captions.press("Space");
  await expect.poll(async () => (await plannerState(page)).sound?.captions).toBe(true);
  await captions.press("Space");
  await expect.poll(async () => (await plannerState(page)).sound?.captions).toBe(false);
  const axe = await new AxeBuilder({ page }).include("dialog[open]").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(axe.violations, JSON.stringify(axe.violations, null, 2)).toEqual([]);
  await snap(page, dir, info, "ugc-options");
  if (info.project.name === "desktop") { const size = page.viewportSize()!; await page.setViewportSize({ width: 768, height: 1024 }); await page.screenshot({ path: `${dir}/ugc-options-768.png`, fullPage: true }); await page.setViewportSize(size); }
  await options.getByRole("button", { name: "Music video", exact: true }).click();
  await expect(options.locator('[data-format-input="music"]')).toContainText("Track");
  await expect(options.locator('[data-format-input="music"]')).toContainText("Needed");
  await expect(options.getByRole("combobox", { name: "Voices" })).toHaveCount(0);
  await expect(options.getByRole("checkbox", { name: /^Captions/ })).toHaveCount(0);
  await expect(options.getByLabel("End card", { exact: true })).toHaveCount(0);
  await options.getByRole("button", { name: "Explainer", exact: true }).click();
  await expect(options.getByRole("checkbox", { name: /^Captions/ })).toBeVisible();
  await expect(options.getByText("Needed", { exact: true })).toHaveCount(0);
  await options.getByRole("button", { name: "UGC ad", exact: true }).click();
  await closePlanOptions(page);
  // Nothing was planned: the primary waits for the product.
  await expect(page.locator(".plan-dock-primary")).toBeDisabled();
  await expect(page.locator(".plan-dock-primary")).toHaveAttribute("title", "Add a product picture first.");
  expect((await plannerState(page)).jobs.filter((job: { kind: string }) => job.kind === "plan")).toHaveLength(plansBefore);
});

test("a planned person joins the cast with one look line, and Make pictures makes their picture before the shots", async ({ page }, info) => {
  await plannerSetup(page); await seedPlan(page, "[plan-cast] A phone ad for a cold brew bottle.");
  const [maya] = await castOf(page);
  expect([maya?.name, maya?.description, maya?.references.length]).toEqual(["Maya", "person, 30s, short black hair, green bomber jacket", 0]);
  await page.goto("/planner?view=board");
  await expect(page.locator("[data-cast-strip]")).toHaveCount(0);
  const before = (await plannerState(page)).jobs.length;
  await expect(page.locator(".plan-dock-primary")).toContainText("Make pictures");
  await page.locator(".plan-dock-primary").click();
  const ask = page.getByRole("dialog", { name: "Confirm generation" });
  await expect(ask).toContainText("Maya first, then each shot.");
  expect((await plannerState(page)).jobs.length).toBe(before);
  await snap(page, dir, info, "cast-first-ask");
  await ask.getByRole("button", { name: "Let it rip", exact: true }).click();
  await expect.poll(async () => (await castOf(page))[0]?.references.length ?? 0, { timeout: 90_000 }).toBe(1);
  await expect.poll(async () => (await plannerState(page)).shots.filter((shot: { startImageAssetId: string | null }) => shot.startImageAssetId).length, { timeout: 90_000 }).toBe(2);
  // Every shot picture of Maya was made from her cast picture.
  const sheet = ((await castOf(page))[0]!.references[0] as { source: { id: string } }).source.id;
  const shotPictures = (await plannerState(page)).jobs.filter((job: { kind: string; payload: { shotPicture?: string; shotId?: string; references?: Array<{ source: { id: string } }> } }) => job.kind === "image" && job.payload.shotPicture === "first");
  const first = (await plannerState(page)).shots[0] as { id: string };
  expect(shotPictures.filter((job: { payload: { shotId?: string } }) => job.payload.shotId === first.id).every((job: { payload: { references?: Array<{ source: { id: string } }> } }) => job.payload.references?.some(use => use.source.id === sheet))).toBe(true);
});

test("spoken lines get voices before the join, after a consent check, and the cut carries them", async ({ page }, info) => {
  await plannerSetup(page); await seedPlan(page, "[plan-cast] A phone ad for a cold brew bottle.");
  const shots = (await plannerState(page)).shots as Array<{ spec?: { sound?: { dialogue?: Array<{ who: string; line: string }> } } }>;
  expect(shots[0]!.spec?.sound?.dialogue?.[0]?.who).toBe("Maya");
  // A film on a voice track (one saved that way, or one whose video model cannot speak): a new film here would speak
  // with the model's own sound and have no voices to make.
  const track = await page.request.post("/api/planner", { data: { action: "set-sound", sound: { talking: "voice", music: null, narratorVoiceId: "" } } });
  expect(track.ok(), await track.text()).toBe(true);
  const render = await page.request.post("/api/planner", { data: { action: "render", scope: { kind: "all" }, confirmRerender: true, generateAudio: false, joinAfter: false, groupId: "formats-render" } });
  expect(render.ok(), await render.text()).toBe(true);
  // This project's two clips have finished, every draft's check is done, and nothing else in it is still working.
  await expect.poll(async () => { const state = await plannerState(page); const ids = new Set(state.shots.map((shot: { id: string }) => shot.id)); const mine = state.jobs.filter((job: { kind: string; payload: { shotId?: string } }) => job.kind === "video" && ids.has(job.payload.shotId ?? "")); return mine.filter((job: { status: string }) => job.status === "succeeded").length === 2 && !state.jobs.some((job: { status: string; qa?: { status?: string } | null }) => job.status === "queued" || job.status === "running" || job.qa?.status === "running"); }, { timeout: 150_000 }).toBe(true);
  await page.goto("/planner?view=watch");
  await expect(page.locator(".plan-dock-primary")).toContainText("Make voices");
  await page.locator(".plan-dock-primary").click();
  const ask = page.getByRole("dialog", { name: "Confirm generation" });
  await expect(ask.getByRole("heading")).toHaveText("Make 1 voice line");
  await expect(ask.getByRole("button", { name: "Let it rip", exact: true })).toBeDisabled();
  await ask.getByRole("checkbox", { name: /I may use these voices/ }).check();
  await snap(page, dir, info, "voices-ask");
  await ask.getByRole("button", { name: "Let it rip", exact: true }).click();
  await expect.poll(async () => (await plannerState(page)).sound.voicesMissing, { timeout: 90_000 }).toBe(0);
  await expect.poll(async () => (await plannerState(page)).jobs.some((job: { kind: string; status: string; payload: { planner?: { use: string } } }) => job.kind === "edit" && job.status === "succeeded" && job.payload.planner?.use === "voice"), { timeout: 90_000 }).toBe(true);
  // Lip sync comes after the voices and before the join: the talking shot's draft is synced to its voice.
  await expect(page.locator(".plan-dock-primary")).toContainText("Lip sync", { timeout: 30_000 });
  await page.locator(".plan-dock-primary").click();
  const sync = page.getByRole("dialog", { name: "Confirm generation" });
  const agree = sync.getByRole("checkbox");
  if (await agree.count() && !(await agree.first().isChecked())) await agree.first().check();
  await sync.getByRole("button", { name: "Let it rip", exact: true }).click();
  await expect.poll(async () => (await plannerState(page)).jobs.some((job: { kind: string; status: string; payload: { planner?: { use: string } } }) => job.kind === "edit" && job.status === "succeeded" && job.payload.planner?.use === "lipsync"), { timeout: 120_000 }).toBe(true);
  // A finished lip sync joins its cut again on its own; otherwise the dock joins it.
  const dock = page.locator(".plan-dock-primary");
  await expect(dock).toContainText(/Join the cut|Make it HD/, { timeout: 30_000 });
  if ((await dock.textContent())?.includes("Join the cut")) {
    await dock.click();
    await page.getByRole("dialog", { name: "Confirm generation" }).getByRole("button", { name: "Let it rip", exact: true }).click();
  }
  await expect.poll(async () => { const cut = (await plannerState(page)).jobs.find((job: { kind: string }) => job.kind === "stitch"); return cut?.status ?? "none"; }, { timeout: 120_000 }).toBe("succeeded");
  const final = await plannerState(page);
  const cut = final.jobs.find((job: { kind: string }) => job.kind === "stitch") as { payload: { clips?: Array<{ assetId: string; volume?: number }>; music?: Array<{ role?: string; startMs: number; chain?: boolean }>; mix?: { roomTone?: number; loudness?: number; check?: { unvoiced: number; unsynced: number } } }; result?: { sound?: { lufs: number | null; problems: unknown[] } } };
  const synced = final.jobs.filter((job: { kind: string; status: string; payload: { planner?: { use: string } } }) => job.kind === "edit" && job.status === "succeeded" && job.payload.planner?.use === "lipsync").map((job: { result: { assetId: string; audioStartMs?: number } }) => job.result);
  const detail = JSON.stringify({ cut: cut.payload, synced, sound: final.sound });
  // The cut carries the voice once, with the mouth made for it: from the voice track (a breath in, through the voice
  // chain, over the muted synced clip) when the worker placed it, else inside the synced clip itself.
  const voices = (cut.payload.music ?? []).filter(row => row.role === "voice");
  if (synced[0]?.audioStartMs !== undefined) {
    expect(voices.map(row => [row.chain, row.startMs]), detail).toEqual([[true, synced[0].audioStartMs]]);
    expect(cut.payload.clips!.find(clip => clip.assetId === synced[0]!.assetId)?.volume, detail).toBe(0);
  } else {
    expect(voices, detail).toEqual([]);
    expect(cut.payload.clips!.map(clip => clip.assetId), detail).toContain(synced[0]!.assetId);
  }
  // Every Planner cut has its room tone, leaves at the platform's loudness and is checked: every line voiced and synced.
  expect(cut.payload.mix, detail).toMatchObject({ loudness: -14, check: { unvoiced: 0, unsynced: 0 } });
  expect(cut.payload.mix!.roomTone).toBeGreaterThan(0);
  expect(cut.result?.sound, detail).toBeDefined();
});

test("Genre is chosen in Plan options, sent with the plan and kept on the project", async ({ page }, info) => {
  await plannerSetup(page); await page.goto("/planner");
  const posts: Array<Record<string, unknown>> = [];
  page.on("request", r => { if (r.method() === "POST" && new URL(r.url()).pathname === "/api/planner") posts.push(r.postDataJSON()); });
  await page.getByLabel("Brief or script", { exact: true }).fill("[plan] A night shift in an empty hospital.");
  await openPlanOptions(page);
  const options = page.getByRole("dialog", { name: "Plan options", exact: true });
  const genre = options.getByRole("combobox", { name: "Genre" });
  await expect(genre).toContainText("Planner picks");
  await genre.click();
  await page.getByRole("option", { name: "Thriller or horror", exact: true }).click();
  await expect(genre).toContainText("Thriller or horror");
  const axe = await new AxeBuilder({ page }).include("dialog[open]").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(axe.violations, JSON.stringify(axe.violations, null, 2)).toEqual([]);
  await snap(page, dir, info, "genre-options");
  await closePlanOptions(page);
  await page.locator(".plan-dock-primary").click();
  await page.getByRole("dialog", { name: "Confirm generation" }).getByRole("button", { name: "Let it rip", exact: true }).click();
  await expect.poll(() => posts.find(body => body.action === "plan")?.genre).toBe("thriller");
  await expect.poll(async () => (await plannerState(page)).project.world.genre, { timeout: 90_000 }).toBe("thriller");
  // Reopening the page keeps the choice.
  await page.reload();
  await openPlanOptions(page);
  await expect(page.getByRole("dialog", { name: "Plan options", exact: true }).getByRole("combobox", { name: "Genre" })).toContainText("Thriller or horror");
});
