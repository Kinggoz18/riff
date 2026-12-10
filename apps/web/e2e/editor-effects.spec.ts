import { expect, test, type Page } from "./test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { shotDir, snap, openEditorControls, closeEditorControls, pickSelect, pickSelectValue, exportEditor } from "./shot";
test.use({ actionTimeout: 10_000 });
const dir = shotDir("editor-effects");
const ffmpeg = [join(process.cwd(), "node_modules/ffmpeg-static/ffmpeg"), join(process.cwd(), "packages/local/node_modules/ffmpeg-static/ffmpeg")].find(existsSync) ?? "ffmpeg";
type Clip = { id: string; assetId: string; effects?: Record<string, unknown> };
type Edit = { project: { id: string }; shots: Clip[]; overlays: Array<{ id: string; scale: number }>; music: Array<{ id: string }>; sequenceRevision: number };
async function current(page: Page) { return (await (await page.request.get("/api/editor")).json()) as Edit; }
async function saved(page: Page) { await expect(page.locator('[data-save-state="saved"]')).toBeVisible(); }
async function setup(page: Page) {
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, replicateKey: "fake-token", falKey: "fake-token", autoTagNewItems: false, modelRoles: { videoPreview: "fal:alibaba/wan-3.0/reference-to-video", videoFinal: "replicate:kwaivgi/kling-v3-omni-video" } } });
  await page.request.post("/api/planner", { data: { action: "reset" } });
  const scratch = mkdtempSync(join(tmpdir(), "agent-editor-effects-"));
  const paths = ["red", "green"].map((color, i) => {
    const path = join(scratch, `Source ${i + 1}.mp4`);
    const made = spawnSync(ffmpeg, ["-y", "-f", "lavfi", "-i", `color=c=${color}:d=3.2:s=128x72:r=25`, "-f", "lavfi", "-i", `sine=frequency=${i === 0 ? 440 : 880}:duration=3.2`, "-pix_fmt", "yuv420p", "-shortest", path], { encoding: "utf8", timeout: 20_000 });
    expect(made.status, made.stderr).toBe(0); return path;
  });
  await page.goto("/editor");
  await page.getByRole("button", { name: "Add clips or photos", exact: true }).click(); const chooser = page.waitForEvent("filechooser"); await page.getByRole("dialog", { name: "Add to your edit", exact: true }).getByRole("button", { name: "Upload from this device", exact: true }).click(); await (await chooser).setFiles(paths);
  await expect(page.locator(".timeline-block")).toHaveCount(2, { timeout: 30_000 }); await saved(page);
  return scratch;
}

test("speed, volume, crop, text, a transition, an overlay and a sound clip are saved, undoable and exported", async ({ page }, info) => {
  test.setTimeout(180_000);
  const scratch = await setup(page);
  try {
    await page.locator(".timeline-block").first().click();
    await openEditorControls(page, "Effects");
    await pickSelect(page, /^Speed$/, /^2x$/); await expect.poll(async () => (await current(page)).shots[0]!.effects?.speed).toBe(2);
    await expect(page.getByText("Output length 1.6 s at 2x")).toBeVisible();
    await pickSelect(page, /^Clip finish$/, /^Natural$/);
    await expect.poll(async () => (await current(page)).shots[0]!.effects?.finish).toBe("natural");
    await page.getByRole("button", { name: "Add text", exact: true }).click();
    await expect.poll(async () => ((await current(page)).shots[0]!.effects?.texts as unknown[] | undefined)?.length).toBe(1);
    const words = page.getByLabel("Words", { exact: true }); await words.fill("Launch day"); await words.blur();
    await expect.poll(async () => ((await current(page)).shots[0]!.effects?.texts as Array<{ text: string }>)[0]!.text).toBe("Launch day");
    // A font and a style of its own, shown in the preview as the export draws them.
    await pickSelect(page, /^Text font$/, /^Display$/); await pickSelect(page, /^Text style$/, /^Box$/);
    type Text = { text: string; x: number; y: number; font?: string; style?: string };
    const firstText = async () => ((await current(page)).shots[0]!.effects?.texts as Text[])[0]!;
    await expect.poll(async () => { const t = await firstText(); return [t.font, t.style]; }).toEqual(["display", "box"]);
    await closeEditorControls(page);
    // Dragged on the picture to a new place, which is saved.
    const onPicture = page.locator(".editor-preview-text", { hasText: "Launch day" });
    await expect(onPicture).toHaveAttribute("data-style", "box");
    const before = await firstText();
    const at = (await onPicture.boundingBox())!, frame = (await page.locator(".editor-picture").first().boundingBox())!;
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2); await page.mouse.down();
    await page.mouse.move(at.x + at.width / 2 - frame.width * 0.2, at.y + at.height / 2 - frame.height * 0.3, { steps: 6 }); await page.mouse.up();
    await expect.poll(async () => { const t = await firstText(); return t.x < before.x - 0.1 && t.y < before.y - 0.15; }).toBe(true);
    await snap(page, dir, info, "text-dragged");
    // The arrow keys nudge it too.
    const moved = await firstText(); await onPicture.focus(); await page.keyboard.press("ArrowRight");
    await expect.poll(async () => Math.round(((await firstText()).x - moved.x) * 100)).toBe(1);
    // A tap on the text, not a drag, opens its settings without moving it.
    const still = await firstText(); await onPicture.click();
    await expect(page.getByLabel("Words", { exact: true })).toBeVisible();
    await expect(page.getByLabel("Words", { exact: true })).toHaveValue("Launch day");
    expect(await firstText()).toMatchObject({ x: still.x, y: still.y });
    await closeEditorControls(page);
    await page.locator(".timeline-block").nth(1).click();
    await openEditorControls(page, "Effects");
    await pickSelect(page, /^Transition style$/, /^Fade$/);
    await expect.poll(async () => (await current(page)).shots[1]!.effects?.transitionIn).toEqual({ kind: "fade", durationMs: 500 });
    await closeEditorControls(page);
    // Transition overlap shortens the edit: 1.6 s + 3.2 s - 0.5 s.
    await expect(page.locator(".editor-monitor [data-playback-position]")).toContainText("0:04.3");
    // Tracks: the first clip becomes an overlay and the second a sound clip.
    await openEditorControls(page, "Tracks");
    // Nothing is picked until you pick: the list prompts, and adding waits for a choice.
    await expect(page.locator("#track-media [data-select-prompt]")).toHaveText("Choose a clip or photo…");
    await expect(page.getByRole("button", { name: "Add as overlay", exact: true })).toBeDisabled();
    await pickSelectValue(page, /^Clip or photo to add$/, (await current(page)).shots[0]!.assetId);
    await page.getByRole("button", { name: "Add as overlay", exact: true }).click();
    await expect.poll(async () => (await current(page)).overlays.length).toBe(1);
    // Shown on the picture where the export puts it, and sized from its corner.
    // It starts at the playhead, so it is on the picture now.
    await closeEditorControls(page);
    const overlay = page.locator(".editor-canvas-overlay").first();
    await expect(overlay).toBeVisible();
    const sizeBefore = (await current(page)).overlays[0]!.scale;
    await overlay.hover();
    const grip = (await overlay.locator(".editor-canvas-handle").boundingBox())!;
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2); await page.mouse.down();
    await page.mouse.move(grip.x + grip.width / 2 + 60, grip.y + grip.height / 2 + 20, { steps: 5 }); await page.mouse.up();
    await expect.poll(async () => (await current(page)).overlays[0]!.scale).toBeGreaterThan(sizeBefore + 0.05);
    await snap(page, dir, info, "overlay-resized");
    // A tap on it opens its settings.
    await overlay.click();
    await expect(page.locator("[data-overlay-section][data-picked]")).toBeVisible();
    await openEditorControls(page, "Tracks");
    await pickSelectValue(page, /^Clip or photo to add$/, (await current(page)).shots[0]!.assetId);
    await page.getByRole("button", { name: "Add as sound", exact: true }).click();
    await expect.poll(async () => (await current(page)).music.length).toBe(1);
    await expect(page.getByRole("list", { name: "Overlay track", exact: true })).toBeVisible();
    await expect(page.getByRole("list", { name: "Sound track", exact: true })).toBeVisible();
    await snap(page, dir, info, "effects-and-tracks");
    // Undo walks back through the sound then the overlay; redo restores them.
    await closeEditorControls(page);
    await page.getByRole("button", { name: "Undo", exact: true }).click(); await expect.poll(async () => (await current(page)).music.length).toBe(0);
    await page.getByRole("button", { name: "Redo", exact: true }).click(); await expect.poll(async () => (await current(page)).music.length).toBe(1);
    await page.reload(); await expect(page.locator(".timeline-block")).toHaveCount(2);
    const saved1 = await current(page);
    expect(saved1.shots[0]!.effects).toMatchObject({ speed: 2 }); expect(saved1.shots[1]!.effects).toMatchObject({ transitionIn: { kind: "fade" } });
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await exportEditor(page);
    const download = page.getByRole("link", { name: "Download", exact: true }); await expect(download).toBeVisible({ timeout: 60_000 });
    const output = await page.request.get((await download.getAttribute("href"))!); expect(output.ok()).toBe(true);
    const path = join(scratch, "export.mp4"); writeFileSync(path, await output.body());
    const audio = spawnSync(ffmpeg, ["-v", "error", "-i", path, "-vn", "-f", "f32le", "-ar", "8000", "-ac", "1", "pipe:1"], { timeout: 20_000 }); expect(audio.status, audio.stderr.toString()).toBe(0);
    const seconds = audio.stdout.length / 4 / 8000;
    expect(seconds).toBeGreaterThan(4.1); expect(seconds).toBeLessThan(4.5);
    // The mix carries the sped-up clip and the added sound clip, so it is not silent.
    let energy = 0; for (let i = 0; i < audio.stdout.length / 4; i++) energy += audio.stdout.readFloatLE(i * 4) ** 2;
    expect(Math.sqrt(energy / (audio.stdout.length / 4))).toBeGreaterThan(0.05);
  } finally { rmSync(scratch, { recursive: true, force: true }); }
});

test("the first clip has nothing to blend from and a bad effect is refused without changing the edit", async ({ page }) => {
  test.setTimeout(120_000);
  const scratch = await setup(page);
  try {
    await page.locator(".timeline-block").first().click();
    await openEditorControls(page, "Effects");
    await expect(page.getByText("The first clip has nothing before it to blend from.")).toBeVisible();
    const before = await current(page);
    const bad = await page.request.post("/api/editor", { data: { action: "sequence-edit", projectId: before.project.id, expectedRevision: before.sequenceRevision, edit: { action: "effects", clipId: before.shots[0]!.id, effects: { speed: 9 } }, groupId: "group_01TESTTESTTESTTESTTESTTEST" } });
    expect(bad.status()).toBe(400);
    expect((await current(page)).sequenceRevision).toBe(before.sequenceRevision);
  } finally { rmSync(scratch, { recursive: true, force: true }); }
});

test("a tall delivery keeps the play controls readable, and exporting the same edit again says it is ready at once", async ({ page }, info) => {
  test.setTimeout(180_000);
  const scratch = await setup(page);
  try {
    const edit = await current(page);
    await page.request.post("/api/editor", { data: { action: "sequence-edit", projectId: edit.project.id, expectedRevision: edit.sequenceRevision, edit: { action: "canvas", canvas: { width: 1080, height: 1920, fit: "pad" } } } });
    await page.reload(); await expect(page.locator(".timeline-block")).toHaveCount(2);
    // The time reads on one line, and the delivery size is named beside Play and opens Export, where it changes.
    const time = page.locator(".editor-monitor [data-playback-position]");
    const box = (await time.boundingBox())!;
    expect(box.height).toBeLessThan(30);
    expect(box.width).toBeGreaterThan(60);
    await expect(page.locator("[data-delivery-chip]")).toHaveText("Portrait 9:16");
    await snap(page, dir, info, "tall-delivery");
    await exportEditor(page);
    const ready = page.locator("[data-editor-note]");
    await expect(ready).toContainText("Your video is ready.", { timeout: 60_000 });
    await ready.getByRole("button", { name: "Dismiss" }).click();
    // The same edit again: the export already made is ready at once, and says so.
    await exportEditor(page);
    await expect(ready).toContainText("Your video is ready.", { timeout: 10_000 });
    await expect(ready.getByRole("link", { name: "Download the video", exact: true })).toBeVisible();
  } finally { rmSync(scratch, { recursive: true, force: true }); }
});
