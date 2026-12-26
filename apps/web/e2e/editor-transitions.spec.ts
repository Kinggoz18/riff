import { expect, test, type Page } from "./test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { shotDir, snap, openEditorControls, closeEditorControls, pickSelect, exportEditor } from "./shot";
test.use({ actionTimeout: 15_000 });
const dir = shotDir("editor-transitions");
const ffmpeg = [join(process.cwd(), "node_modules/ffmpeg-static/ffmpeg"), join(process.cwd(), "packages/local/node_modules/ffmpeg-static/ffmpeg")].find(existsSync) ?? "ffmpeg";
type Clip = { id: string; assetId: string; title: string; durationMs: number; trimInMs: number; trimOutMs: number | null; effects?: { transitionIn?: { kind: string; durationMs: number } } };
type Edit = { project: { id: string }; shots: Clip[]; sequenceRevision: number; stitchAssetId: string | null };
const current = async (page: Page) => (await (await page.request.get("/api/editor")).json()) as Edit;
const saved = (page: Page) => expect(page.locator('[data-save-state="saved"]')).toBeVisible();
const run = (args: string[]) => { const made = spawnSync(ffmpeg, ["-v", "error", ...args], { timeout: 40_000, maxBuffer: 1 << 27 }); expect(made.status, made.stderr.toString()).toBe(0); return made.stdout; };
async function edit(page: Page, change: Record<string, unknown>) {
  const at = await current(page);
  const got = await page.request.post("/api/editor", { data: { action: "sequence-edit", projectId: at.project.id, expectedRevision: at.sequenceRevision, edit: change, groupId: "group_01TESTTESTTESTTESTTESTTEST" } });
  expect(got.ok(), await got.text()).toBe(true);
}

/** Two clips nobody can mistake for each other, each with a mark off to one side, so a wipe or a slide in the wrong place shows. */
const PICTURES = [
  "color=c=0xb83020:s=320x180:r=30:d=3,drawbox=x=20:y=16:w=70:h=60:color=0xf4e8d0:t=fill,drawbox=x=200:y=120:w=90:h=40:color=0x401008:t=fill",
  "color=c=0x1f4fb0:s=320x180:r=30:d=3,drawbox=x=220:y=20:w=80:h=70:color=0xffd84a:t=fill,drawbox=x=16:y=110:w=60:h=50:color=0x0a1c48:t=fill",
];
async function setup(page: Page) {
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, replicateKey: "fake-token", falKey: "fake-token", autoTagNewItems: false } });
  const made = await page.request.post("/api/planner", { data: { action: "create-project" } });
  const { id } = await made.json() as { id: string };
  const scratch = mkdtempSync(join(tmpdir(), "riff-transitions-"));
  for (const [i, picture] of PICTURES.entries()) {
    const path = join(scratch, `clip-${i}.mp4`);
    run(["-y", "-f", "lavfi", "-i", picture, "-f", "lavfi", "-i", `sine=frequency=${i ? 880 : 440}:duration=3`, "-pix_fmt", "yuv420p", "-c:v", "libx264", "-crf", "12", "-shortest", path]);
    const upload = await page.request.post("/api/uploads", { multipart: { file: { name: i ? "Harbour.mp4" : "Market.mp4", mimeType: "video/mp4", buffer: readFileSync(path) } } });
    expect(upload.ok(), await upload.text()).toBe(true);
    const { assetId } = await upload.json() as { assetId: string };
    const added = await page.request.post("/api/editor", { data: { action: "add-clip", projectId: id, assetId, name: i ? "Harbour" : "Market" } });
    expect(added.ok(), await added.text()).toBe(true);
  }
  await page.addInitScript(projectId => sessionStorage.setItem("riff.project", projectId), id);
  return scratch;
}
async function open(page: Page) {
  await page.goto("/editor");
  await expect(page.locator(".timeline-block").first()).toBeVisible();
  await expect.poll(() => page.locator(".editor-layer:not([data-beside]) video").evaluate((video: HTMLVideoElement) => video.readyState).catch(() => 4)).toBeGreaterThanOrEqual(3);
}
const join1 = (page: Page) => page.locator("[data-timeline-join]");
const playhead = (page: Page) => page.getByRole("slider", { name: "Sequence playhead", exact: true });
/** The two clips have been put where they belong and have a picture there. */
const settled = (page: Page) => expect.poll(() => page.locator(".editor-layer video").evaluateAll(all => (all as HTMLVideoElement[]).every(video => video.readyState >= 2 && !video.seeking)), { timeout: 20_000 }).toBe(true);

/** How far apart two pictures are, 0 to 255, read at the size of a thumbnail: grain and edges aside, whether they show the same thing. */
function apart(a: Buffer, b: Buffer): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i]! - b[i]!);
  return sum / a.length;
}
const THUMB = ["-frames:v", "1", "-vf", "crop=iw*0.94:ih*0.94,scale=64:36:flags=area", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"];

test("a transition looks in the preview as it does in the export, at its start, in its middle and at its end", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The same player and the same export; the phone's own checks are below.");
  test.setTimeout(420_000);
  const scratch = await setup(page);
  try {
    const [first, second] = (await current(page)).shots;
    const cases = [
      ...["fade", "dissolve", "wipeleft", "slideup"].map(kind => ({ name: kind, first: {}, second: { transitionIn: { kind, durationMs: 1000 } } })),
      // Speed, trims, crop and text each move with their own clip.
      { name: "slideup with speed, crop and text", trim: true, first: { speed: 1.5, crop: { zoom: 1.6, x: 0.1, y: 0.1 } }, second: { speed: 0.75, crop: null, texts: [{ id: "t1", text: "HARBOUR", startMs: 0, endMs: 2000, x: 0.5, y: 0.5, size: 0.2, color: "#ffffff" }], transitionIn: { kind: "slideup", durationMs: 800 } } },
    ];
    for (const row of cases) {
      // A transition the new lengths have no room for would be refused.
      await edit(page, { action: "effects", clipId: second!.id, effects: { transitionIn: null } });
      if ("trim" in row) { await edit(page, { action: "trim", clipId: first!.id, trimInMs: 400, trimOutMs: 2800 }); await edit(page, { action: "trim", clipId: second!.id, trimInMs: 600, trimOutMs: 2700 }); }
      if (Object.keys(row.first).length) await edit(page, { action: "effects", clipId: first!.id, effects: row.first });
      await edit(page, { action: "effects", clipId: second!.id, effects: row.second });
      await open(page);
      const spanA = "trim" in row ? 2400 / 1.5 : (await current(page)).shots[0]!.durationMs, ms = row.second.transitionIn.durationMs, start = spanA - ms;
      const shown: Array<{ at: number; picture: Buffer }> = [];
      for (const share of [0, 0.25, 0.5, 0.75, 0.97]) {
        await playhead(page).fill(String(Math.round(start + share * ms)));
        await settled(page);
        await page.waitForTimeout(150);
        const at = Number(await playhead(page).inputValue());
        // On the nearest frame of the cut.
        expect(Math.abs(at - (start + share * ms)), `${row.name}: the playhead stands where it was put`).toBeLessThan(18);
        const png = await page.locator(".editor-picture").screenshot({ path: join(dir, `preview-${row.name.split(" ").join("-")}-${share}.png`) });
        const path = join(scratch, "preview.png"); writeFileSync(path, png);
        shown.push({ at, picture: run(["-i", path, ...THUMB]) });
      }
      await exportEditor(page);
      const download = page.getByRole("link", { name: "Download", exact: true });
      await expect(download).toBeVisible({ timeout: 90_000 });
      const made = await page.request.get((await download.getAttribute("href"))!);
      const path = join(scratch, "export.mp4"); writeFileSync(path, await made.body());
      for (const { at, picture } of shown) {
        // The frame an export shows at that time, and the ones either side: the two clocks may round to neighbouring frames.
        const near = [-1, 0, 1].map(step => apart(picture, run(["-ss", (Math.max(0, at / 1000 + step / 30 - 0.005)).toFixed(3), "-i", path, ...THUMB])));
        console.log(`${row.name} at ${at} ms: ${near.map(value => value.toFixed(1)).join(" / ")} of 255 apart`);
        // Compression washes the colour out of a dissolve's specks a little, and the export draws a text's outline softer. The specks
        // themselves are held to the export's own, one by one, in `transition-look.test.ts`.
        expect(Math.min(...near), `${row.name} at ${at} ms`).toBeLessThan(row.name === "dissolve" || "trim" in row ? 12 : 6);
      }
    }
  } finally { rmSync(scratch, { recursive: true, force: true }); }
});

test("playing through a transition shows both clips, crosses their sound and never goes back or goes black", async ({ page }, info) => {
  test.setTimeout(120_000);
  const scratch = await setup(page);
  try {
    const [first, second] = (await current(page)).shots, total = first!.durationMs + second!.durationMs - 1000;
    await edit(page, { action: "effects", clipId: second!.id, effects: { transitionIn: { kind: "fade", durationMs: 1000 } } });
    await open(page);
    await expect(page.locator("[data-playback-position]")).toContainText(`/ 0:0${(total / 1000).toFixed(1)}`);
    await playhead(page).fill(String(first!.durationMs - 1300));
    await settled(page);
    await page.evaluate(() => {
      const log: unknown[] = []; Object.assign(window, { seen: log });
      const look = () => {
        const layers = [...document.querySelectorAll<HTMLElement>(".editor-layer")].map(node => { const video = node.querySelector("video")!; (video as { mark?: number }).mark ??= Math.random(); return { mark: (video as { mark?: number }).mark, part: node.dataset.blend ?? null, main: node.dataset.beside === undefined, opacity: Number(getComputedStyle(node).opacity), hidden: getComputedStyle(node).visibility === "hidden", volume: video.volume, time: video.currentTime, ready: video.readyState, src: video.src.split("/").pop() }; });
        log.push({ at: Number((document.querySelector(".timeline-scrub") as HTMLInputElement).value), layers });
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    await page.getByRole("button", { name: "Play", exact: true }).click();
    await expect.poll(async () => Number(await playhead(page).inputValue()), { timeout: 20_000 }).toBeGreaterThan(first!.durationMs + 400);
    await page.getByRole("button", { name: "Pause", exact: true }).click();
    type Layer = { mark: number; part: string | null; main: boolean; opacity: number; hidden: boolean; volume: number; time: number; ready: number; src: string };
    const seen = await page.evaluate(() => (window as unknown as { seen: Array<{ at: number; layers: Layer[] }> }).seen) as Array<{ at: number; layers: Layer[] }>;
    // Time only goes forward: the overlap is played once, not once for each clip.
    for (let i = 1; i < seen.length; i++) expect(seen[i]!.at, `frame ${i} after ${seen[i - 1]!.at}`).toBeGreaterThanOrEqual(seen[i - 1]!.at);
    const mixed = seen.filter(row => row.layers.some(layer => layer.part === "over"));
    expect(mixed.length).toBeGreaterThan(10);
    for (const row of mixed) {
      const over = row.layers.find(layer => layer.part === "over")!, under = row.layers.find(layer => layer.part === "under")!;
      expect(over.volume + under.volume).toBeCloseTo(1, 1);
      expect(over.opacity).toBeCloseTo(over.volume, 1);
      expect(over.src).toBe(second!.assetId);
    }
    expect(Math.min(...mixed.map(row => row.layers.find(layer => layer.part === "over")!.opacity))).toBeLessThan(0.25);
    expect(Math.max(...mixed.map(row => row.layers.find(layer => layer.part === "over")!.opacity))).toBeGreaterThan(0.75);
    // There is always a clip in view with a frame to show.
    for (const row of seen) expect(row.layers.some(layer => layer.main && !layer.hidden && layer.ready >= 2), `at ${row.at}`).toBe(true);
    // The clip that came in is the one that carries on: the same picture, never loaded again.
    const coming = mixed[0]!.layers.find(layer => layer.part === "over")!, after = seen.at(-1)!.layers.find(layer => layer.main)!;
    expect(after.src).toBe(second!.assetId);
    expect(after.mark).toBe(coming.mark);
    await expect(page.locator(".timeline-block").nth(1)).toHaveAttribute("aria-pressed", "true");
    await snap(page, dir, info, "after-play-through");
  } finally { rmSync(scratch, { recursive: true, force: true }); }
});

test("the picture holds on the last frame for a clip still loading, and cuts to one that never comes", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The same player on a phone.");
  test.setTimeout(120_000);
  const scratch = await setup(page);
  try {
    const [first, second] = (await current(page)).shots;
    await edit(page, { action: "effects", clipId: second!.id, effects: { transitionIn: { kind: "wipeleft", durationMs: 800 } } });
    let release = () => {}; const held = new Promise<void>(resolve => { release = resolve; });
    await page.route(`**/api/media/${second!.assetId}`, async route => { await held; await route.continue().catch(() => {}); });
    await open(page);
    await playhead(page).fill(String(first!.durationMs - 1100));
    await page.getByRole("button", { name: "Play", exact: true }).click();
    const start = first!.durationMs - 800;
    await expect.poll(async () => Number(await playhead(page).inputValue())).toBeGreaterThanOrEqual(start);
    await page.waitForTimeout(700);
    // Still playing as far as anyone can tell, on the frame the transition starts from.
    expect(Number(await playhead(page).inputValue())).toBeLessThan(start + 200);
    await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
    await expect(page.locator(".editor-layer[data-beside]")).toBeHidden();
    release();
    await expect.poll(async () => Number(await playhead(page).inputValue()), { timeout: 20_000 }).toBeGreaterThan(start + 500);
    await page.unroute(`**/api/media/${second!.assetId}`);
    await page.route(`**/api/media/${second!.assetId}`, route => route.abort());
    await open(page);
    await playhead(page).fill(String(start - 200));
    await page.getByRole("button", { name: "Play", exact: true }).click();
    await expect(page.locator(".timeline-block").nth(1)).toHaveAttribute("aria-pressed", "true", { timeout: 20_000 });
  } finally { rmSync(scratch, { recursive: true, force: true }); }
});

test("a transition is its own bar on the timeline: it opens its settings, and Delete removes it and not a clip", async ({ page }, info) => {
  test.setTimeout(180_000);
  const phone = info.project.name === "mobile";
  const scratch = await setup(page);
  const kindNow = async () => (await current(page)).shots[1]!.effects?.transitionIn ?? null;
  try {
    await open(page);
    await expect(join1(page)).toHaveCount(0);
    // Added in Look, it is on the picture and on the timeline at once.
    await page.locator(".timeline-block").nth(1).click();
    await openEditorControls(page, "Effects");
    await pickSelect(page, /^Transition style$/, /^Fade$/);
    await expect.poll(kindNow).toEqual({ kind: "fade", durationMs: 500 });
    await expect(page.locator(".editor-layer[data-blend=over]")).toHaveCSS("opacity", "0.5");
    await expect(page.getByText("Shown in the export.")).toHaveCount(0);
    await closeEditorControls(page);
    await expect(join1(page)).toHaveAccessibleName("Fade, 0.5 s into Harbour");
    // It lies over the two clips it joins, as wide as they overlap.
    // Measured together, since the timeline is still growing into the space the inspector left.
    const [bar, a, b] = await page.evaluate(() => [".timeline-join", ".timeline-item:nth-child(1)", ".timeline-item:nth-child(2)"].map(name => { const { left, right, width } = document.querySelector(`.timeline-row ${name}`)!.getBoundingClientRect(); return { left, right, width }; }));
    expect(Math.abs((bar!.left + bar!.right) / 2 - (b!.left + a!.right) / 2)).toBeLessThan(2);
    expect(Math.abs(bar!.width - Math.max(28, a!.right - b!.left))).toBeLessThan(2);
    // A finger has 44 px to land on.
    const reach = await join1(page).evaluate(node => { const box = node.getBoundingClientRect(), x = box.left + box.width / 2; const hit = (dx: number, dy: number) => document.elementFromPoint(x + dx, box.top + dy)?.closest("[data-timeline-join]") === node; return [hit(0, -7), hit(0, 35), hit(-21, 12), hit(21, 12)]; });
    expect(reach).toEqual([true, true, true, true]);

    // Selected, it is what is selected, and its settings open with the picture halfway through it.
    await page.locator(".timeline-block").first().click();
    await closeEditorControls(page);
    await snap(page, dir, info, "transition-not-selected");
    await join1(page).click();
    await expect(join1(page)).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".timeline-block[aria-pressed=true]")).toHaveCount(0);
    await expect(page.locator("[data-transition-settings]")).toBeInViewport();
    await expect(page.getByRole("combobox", { name: "Transition style" })).toContainText("Fade");
    await settled(page);
    await snap(page, dir, info, "transition-selected");
    // A new style shows on the picture as it is chosen.
    await pickSelect(page, /^Transition style$/, /^Dissolve$/);
    await expect(page.locator(".editor-specks")).toBeVisible();
    await pickSelect(page, /^Transition length$/, /^1 s$/);
    await expect.poll(kindNow).toEqual({ kind: "dissolve", durationMs: 1000 });
    await pickSelect(page, /^Transition style$/, /^Wipe$/);
    await expect(page.locator(".editor-layer[data-blend=over]")).toHaveCSS("clip-path", /inset\(0(px)? 0(px)? 0(px)? 50(\.\d+)?%\)/);
    await saved(page);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    // Played from here, it starts at its first frame and stops by itself just after its last.
    await page.getByRole("button", { name: "Play transition", exact: true }).click();
    // On a phone the settings make way for the picture.
    if (phone) await expect(page.locator(".kit-inspector")).toBeHidden();
    await expect.poll(async () => Number(await playhead(page).inputValue()), { timeout: 20_000 }).toBeGreaterThan(3000 + 500);
    await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();
    await closeEditorControls(page);

    // Delete, with the bar selected, removes the transition; Undo brings it back.
    await join1(page).click();
    await closeEditorControls(page);
    await join1(page).focus();
    await page.keyboard.press("Delete");
    await expect.poll(kindNow).toBeNull();
    await expect(join1(page)).toHaveCount(0);
    await expect(page.locator(".timeline-block")).toHaveCount(2);
    await expect(page.locator(".timeline-block").nth(1)).toBeFocused();
    await saved(page);
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect.poll(kindNow).toEqual({ kind: "wipeleft", durationMs: 1000 });
    await expect(join1(page)).toHaveCount(1);
    // Its own menu does the same.
    await join1(page).click();
    await closeEditorControls(page);
    await page.getByRole("button", { name: "Transition actions", exact: true }).click();
    const menu = page.getByRole("menu", { name: "Transition actions", exact: true });
    await expect(menu.getByRole("menuitem")).toHaveText([/Play transition/, /Remove transition/]);
    await snap(page, dir, info, "transition-menu");
    await menu.getByRole("menuitem", { name: /Remove transition/ }).click();
    await expect.poll(kindNow).toBeNull();
    await expect(page.locator(".timeline-block")).toHaveCount(2);
    // With no transition selected, Delete is the clip's again.
    await saved(page);
    await page.locator(".timeline-block").nth(1).click();
    await closeEditorControls(page);
    await page.locator(".timeline-block").nth(1).focus();
    await page.keyboard.press("Delete");
    await expect(page.locator(".timeline-block")).toHaveCount(1);
  } finally { rmSync(scratch, { recursive: true, force: true }); }
});

test("a transition goes when a trim leaves its clips too short for it, on the screen as in the saved edit", async ({ page }) => {
  test.setTimeout(120_000);
  const scratch = await setup(page);
  try {
    const [, second] = (await current(page)).shots;
    await edit(page, { action: "effects", clipId: second!.id, effects: { transitionIn: { kind: "fade", durationMs: 1000 } } });
    await open(page);
    await expect(join1(page)).toHaveCount(1);
    await page.locator(".timeline-block").nth(1).click();
    await openEditorControls(page, "Clip");
    await page.getByLabel("Out", { exact: true }).fill("1200");
    await expect(join1(page)).toHaveCount(0);
    await saved(page);
    await expect.poll(async () => (await current(page)).shots[1]!.effects?.transitionIn ?? null).toBeNull();
  } finally { rmSync(scratch, { recursive: true, force: true }); }
});
