import { expect, test, type Page } from "./test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { shotDir, snap, openEditorControls, closeEditorControls, editorClipMenu, openEditorAssets, exportEditor } from "./shot";
test.use({ actionTimeout: 10_000 });
const dir = shotDir("editor-workspace");
const ffmpeg = [join(process.cwd(), "node_modules/ffmpeg-static/ffmpeg"), join(process.cwd(), "packages/local/node_modules/ffmpeg-static/ffmpeg")].find(existsSync) ?? "ffmpeg";
type Clip = { id: string; assetId: string; trimInMs: number; trimOutMs: number | null; durationMs: number };
async function current(page: Page) { return (await (await page.request.get("/api/editor")).json()) as { project: { id: string }; shots: Clip[]; sequenceRevision: number }; }
async function saved(page: Page) { await expect(page.locator('[data-save-state="saved"]')).toBeVisible(); }
async function setup(page: Page, count = 3) {
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, replicateKey: "fake-token", falKey: "fake-token", autoTagNewItems: false, modelRoles: { videoPreview: "fal:alibaba/wan-3.0/reference-to-video", videoFinal: "replicate:kwaivgi/kling-v3-omni-video" } } });
  await page.request.post("/api/planner", { data: { action: "reset" } });
  const scratch = mkdtempSync(join(tmpdir(), "agent-20261030-1550-studio-e2-"));
  const paths = ["red", "green", "blue"].slice(0, count).map((color, i) => {
    const path = join(scratch, `Source ${i + 1}.mp4`);
    const made = spawnSync(ffmpeg, ["-y", "-f", "lavfi", "-i", `color=c=${color}:d=3.2:s=64x64:r=25`, "-f", "lavfi", "-i", `sine=frequency=${i === 2 ? 880 : 440}:duration=3.2`, "-pix_fmt", "yuv420p", "-shortest", path], { encoding: "utf8", timeout: 20_000 });
    expect(made.status, made.stderr).toBe(0); return path;
  });
  await page.goto("/editor");
  await page.getByRole("button", { name: "Add clips or photos", exact: true }).click(); const chooser = page.waitForEvent("filechooser"); await page.getByRole("dialog", { name: "Add to your edit", exact: true }).getByRole("button", { name: "Upload from this device", exact: true }).click(); await (await chooser).setFiles(paths);
  await expect(page.locator(".timeline-block")).toHaveCount(count, { timeout: 30_000 }); await saved(page);
  return scratch;
}
function frequency(bytes: Buffer, start: number, length: number) {
  let count = 0; const from = Math.round(start * 8000); const to = Math.min(bytes.length / 4, Math.round((start + length) * 8000));
  for (let i = from + 1; i < to; i++) if (bytes.readFloatLE((i - 1) * 4) <= 0 && bytes.readFloatLE(i * 4) > 0) count++;
  return count / ((to - from) / 8000);
}

test("three clips can be finished entirely through the workspace and export the same picture and sound", async ({ page }, info) => {
  test.setTimeout(120_000);
  const before = await (await page.request.get("/api/jobs?limit=200")).json(); const known = new Set((before.items ?? []).map((job: { id: string }) => job.id));
  const scratch = await setup(page);
  try {
    const originals = (await current(page)).shots;
    await page.locator(".timeline-block").nth(1).click(); await (await editorClipMenu(page)).getByRole("menuitem", { name: "Remove from timeline", exact: true }).click();
    await expect(page.locator(".timeline-block")).toHaveCount(2);
    await page.locator(".timeline-block").first().click();
    await closeEditorControls(page);
    const ruler = page.locator("[data-timeline-ruler]"); const box = (await ruler.boundingBox())!;
    await ruler.click({ position: { x: box.width / 4, y: box.height / 2 } });
    await (await editorClipMenu(page)).getByRole("menuitem", { name: "Split at playhead", exact: true }).click(); await expect(page.locator(".timeline-block")).toHaveCount(3);
    await (await editorClipMenu(page)).getByRole("menuitem", { name: "Duplicate clip", exact: true }).click(); await expect(page.locator(".timeline-block")).toHaveCount(4);
    await openEditorControls(page, "Clip");
    await page.getByLabel("In", { exact: true }).fill("1800"); await page.getByLabel("Out", { exact: true }).fill("2400"); await saved(page);
    await (await editorClipMenu(page)).getByRole("menuitem", { name: "Move later", exact: true }).click();
    await expect(page.getByRole("slider", { name: "Sequence playhead", exact: true })).toHaveValue("6400");
    await expect(page.locator(".editor-monitor [data-playback-position]")).toHaveText("0:06.4 / 0:07.0");
    await page.getByRole("button", { name: "Undo", exact: true }).click(); await expect(page.getByRole("slider", { name: "Sequence playhead", exact: true })).toHaveValue("3200"); await page.getByRole("button", { name: "Redo", exact: true }).click(); await expect(page.getByRole("slider", { name: "Sequence playhead", exact: true })).toHaveValue("6400");
    await page.locator(".timeline-block").first().click(); await openEditorControls(page, "Clip"); await page.getByLabel("Out", { exact: true }).fill("1000"); await saved(page);
    const removeTrim = page.getByRole("button", { name: "Remove trim", exact: true }); await removeTrim.click(); await saved(page);
    await expect(page.getByLabel("In", { exact: true })).toHaveValue("0"); await expect(removeTrim).toBeDisabled(); expect((await current(page)).shots[0]!.trimOutMs).toBeNull();
    await page.getByLabel("Out", { exact: true }).fill("1000"); await saved(page);
    const edit = await current(page); expect(edit.shots).toHaveLength(4); expect(edit.shots[0]!.trimOutMs).toBe(1000);
    expect(edit.shots.at(-1)).toMatchObject({ trimInMs: 1800, trimOutMs: 2400, assetId: originals[0]!.assetId });
    await page.reload(); await expect(page.locator(".timeline-block")).toHaveCount(4); await openEditorControls(page, "Clip"); await expect(page.getByLabel("Out", { exact: true })).toHaveValue("1000");
    expect((await current(page)).shots.map(clip => [clip.id, clip.assetId, clip.trimInMs, clip.trimOutMs])).toEqual(edit.shots.map(clip => [clip.id, clip.assetId, clip.trimInMs, clip.trimOutMs]));
    const assets = await openEditorAssets(page);
    await expect(assets.locator(`.editor-bin [data-media-thumbnail="${originals[1]!.assetId}"]`)).toBeVisible();
    await assets.getByRole("button", { name: "Close project pane", exact: true }).click();
    expect((await page.request.get(`/api/media/${originals[1]!.assetId}`, { headers: { Range: "bytes=0-99" } })).status()).toBe(206);
    await expect(page.locator(".btn-primary")).toHaveCount(1); await snap(page, dir, info, "finished-sequence");
    await exportEditor(page); const download = page.getByRole("link", { name: "Download", exact: true }); await expect(download).toBeVisible({ timeout: 30_000 });
    const output = await page.request.get((await download.getAttribute("href"))!); expect(output.ok()).toBe(true);
    const path = join(scratch, "export.mp4"); writeFileSync(path, await output.body());
    const audio = spawnSync(ffmpeg, ["-v", "error", "-i", path, "-vn", "-f", "f32le", "-ar", "8000", "-ac", "1", "pipe:1"], { timeout: 20_000 }); expect(audio.status, audio.stderr.toString()).toBe(0);
    const spans = edit.shots.map(clip => ((clip.trimOutMs ?? clip.durationMs) - clip.trimInMs) / 1000); const duration = spans.reduce((sum, span) => sum + span, 0);
    expect(Math.abs(audio.stdout.length / 4 / 8000 - duration)).toBeLessThan(0.15);
    expect(frequency(audio.stdout, 0.2, 0.5)).toBeGreaterThan(425); expect(frequency(audio.stdout, 0.2, 0.5)).toBeLessThan(455);
    const blueAt = spans[0]! + spans[1]! + 0.4;
    expect(frequency(audio.stdout, blueAt, 0.5)).toBeGreaterThan(860); expect(frequency(audio.stdout, blueAt, 0.5)).toBeLessThan(900);
    for (const [time, channel] of [[0.3, 0], [blueAt, 2]] as const) { const frame = spawnSync(ffmpeg, ["-v", "error", "-ss", String(time), "-i", path, "-frames:v", "1", "-vf", "scale=1:1", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"], { timeout: 20_000 }); expect(frame.status).toBe(0); expect(frame.stdout[channel]).toBeGreaterThan(100); expect(frame.stdout[channel]).toBeGreaterThan(frame.stdout[channel === 0 ? 2 : 0]! * 3); }
    const after = await (await page.request.get("/api/jobs?limit=200")).json(); expect(after.items.filter((job: { id: string }) => !known.has(job.id)).every((job: { kind: string }) => ["stitch", "export", "trim"].includes(job.kind))).toBe(true);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  } finally { rmSync(scratch, { recursive: true, force: true }); }
});

test("scrubbing, trim gestures, keyboard commands and workspace preferences are functional", async ({ page }, info) => {
  test.setTimeout(120_000); const scratch = await setup(page, 1);
  try {
    const posts: unknown[] = []; page.on("request", request => { if (request.method() === "POST" && new URL(request.url()).pathname === "/api/editor") posts.push(request.postDataJSON()); });
    const ruler = page.getByRole("slider", { name: "Sequence playhead", exact: true });
    // Arrows step one frame of the cut (30 a second), Shift and an arrow one second.
    await ruler.focus(); await page.keyboard.press("Home"); await page.keyboard.press("ArrowRight"); await expect(ruler).toHaveValue("33");
    await page.keyboard.press("Shift+ArrowRight"); await expect(ruler).toHaveValue("1033");
    const rulerBar = page.locator("[data-timeline-ruler]"); const box = (await rulerBar.boundingBox())!;
    await rulerBar.click({ position: { x: box.width / 4, y: box.height / 2 } });
    await expect.poll(() => page.locator(".editor-monitor video").evaluate(video => (video as HTMLVideoElement).currentTime)).toBeGreaterThan(0.5);
    const edge = page.getByRole("slider", { name: "Trim in edge", exact: true }); await edge.focus(); await page.keyboard.press("ArrowRight"); await saved(page); await openEditorControls(page, "Clip"); await expect(page.getByLabel("In", { exact: true })).toHaveValue("10"); await closeEditorControls(page);
    await edge.focus(); await page.keyboard.press("End"); await saved(page); const bounded = (await current(page)).shots[0]!; expect(bounded.trimInMs).toBe(bounded.durationMs - 1);
    await page.getByRole("button", { name: "Undo", exact: true }).click(); await openEditorControls(page, "Clip"); await expect(page.getByLabel("In", { exact: true })).toHaveValue("10"); await closeEditorControls(page);
    await edge.scrollIntoViewIfNeeded();
    const handle = (await edge.boundingBox())!; const count = posts.length; await page.mouse.move(handle.x + 22, handle.y + 22); await page.mouse.down(); await page.mouse.move(handle.x + 62, handle.y + 22);
    await expect(page.getByRole("button", { name: "Export", exact: true })).toBeDisabled(); await page.waitForTimeout(300); expect(posts).toHaveLength(count); await page.mouse.up(); await saved(page); expect(posts).toHaveLength(count + 1);
    const originalIn = (await current(page)).shots[0]!.trimInMs; const cancelCount = posts.length; await edge.scrollIntoViewIfNeeded(); const again = (await edge.boundingBox())!;
    await page.mouse.move(again.x + 22, again.y + 22); await page.mouse.down(); await page.mouse.move(again.x + 60, again.y + 22); await page.keyboard.press("Escape"); await page.mouse.up(); await expect.poll(async () => (await current(page)).shots[0]!.trimInMs).toBe(originalIn); expect(posts).toHaveLength(cancelCount);
    const duplicate = (await editorClipMenu(page)).getByRole("menuitem", { name: "Duplicate clip", exact: true }); await duplicate.focus(); await page.keyboard.press("Space"); await expect(page.locator(".timeline-block")).toHaveCount(2);
    await openEditorControls(page, "Generation"); await page.getByLabel("Prompt", { exact: true }).fill("A red card turns slowly"); await saved(page); await closeEditorControls(page);
    await page.locator(".timeline-block").first().click(); await openEditorControls(page, "Generation"); await expect(page.getByLabel("Prompt", { exact: true })).toHaveValue("A red card turns slowly"); await closeEditorControls(page);
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await page.locator(".timeline-snap").click();
    const optionsButton = page.getByRole("button", { name: "Timeline options", exact: true });
    await optionsButton.click();
    const options = page.getByRole("dialog", { name: "Timeline options", exact: true });
    // It opens beside its button, lined up with the button's right edge (or the whole width on a phone), never over the
    // inspector, and stays beside it when the timeline's height changes under it.
    const beside = async () => {
      const b = (await optionsButton.boundingBox())!, d = (await options.locator(".sheet").boundingBox())!;
      const lined = Math.abs(d.x + d.width - (b.x + b.width)) <= 2 || d.x <= 9;
      const touching = Math.abs(d.y + d.height - b.y) <= 6 || Math.abs(d.y - (b.y + b.height)) <= 6;
      return lined && touching;
    };
    await expect.poll(beside).toBe(true);
    await snap(page, dir, info, "timeline-options");
    const zoom = options.getByRole("slider", { name: "Timeline zoom", exact: true });
    await zoom.focus(); await page.keyboard.press("ArrowRight"); await page.keyboard.press("ArrowRight"); await expect(zoom).toHaveValue("2");
    const height = options.getByRole("slider", { name: "Timeline height", exact: true });
    await height.focus(); await page.keyboard.press("ArrowRight"); await expect(height).toHaveValue("248");
    await expect.poll(beside).toBe(true);
    await options.getByRole("button", { name: "Close", exact: true }).click();
    await page.reload(); await expect(page.getByRole("switch", { name: "Snap to edges", exact: true })).not.toBeChecked();
    await page.getByRole("button", { name: "Timeline options", exact: true }).click();
    await expect(zoom).toHaveValue("2"); await expect(height).toHaveValue("248");
    await options.getByRole("button", { name: "Close", exact: true }).click();
    await openEditorControls(page, "Generation"); await expect(page.getByLabel("Prompt", { exact: true })).toBeVisible(); await closeEditorControls(page);
    await page.locator(".editor-monitor").focus(); const beforeR = posts.length; await page.keyboard.press("r"); await expect(page.getByRole("button", { name: "Reshoot", exact: true })).toBeFocused(); expect(posts).toHaveLength(beforeR); await closeEditorControls(page);
    await page.keyboard.press("Escape"); await expect(page.locator('.timeline-block[aria-pressed="true"]')).toHaveCount(0); await page.locator(".timeline-block").first().click(); await closeEditorControls(page);
    await page.emulateMedia({ reducedMotion: "reduce" }); await expect(page.locator(".timeline-playhead-motion")).toHaveCount(0);
    await snap(page, dir, info, "keyboard-gesture"); expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    for (const width of [1024, 1920]) { await page.setViewportSize({ width, height: 900 }); await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true); await expect(page.locator(".editor-monitor")).toBeVisible(); }
  } finally { rmSync(scratch, { recursive: true, force: true }); }
});

test("a clip's menu outlives the end of an earlier scroll, and closes when its clip is scrolled away", async ({ page }) => {
  const scratch = await setup(page, 3);
  try {
    await page.locator(".timeline-block").first().click();
    const menu = await editorClipMenu(page), rail = page.locator(".timeline-scroll");
    // A swiped timeline sends its last scroll after the tap that opened the menu: nothing under the menu has moved.
    await rail.evaluate(node => { node.dispatchEvent(new Event("scroll")); });
    await page.waitForTimeout(200); await expect(menu).toBeVisible();
    // Room to scroll at any width, then a scroll that carries the clip and its button away.
    await rail.evaluate(node => { (node as HTMLElement).style.width = "300px"; node.scrollLeft = 120; });
    await expect.poll(() => rail.evaluate(node => node.scrollLeft)).toBeGreaterThan(20);
    await expect(menu).toBeHidden();
  } finally { rmSync(scratch, { recursive: true, force: true }); }
});

test("a failed export is one line above the picture: it tries again, and is reported from a sheet", async ({ page }, info) => {
  const scratch = await setup(page, 2);
  try {
    let exports = 0;
    await page.route("**/api/editor", async (route) => {
      const body = route.request().method() === "POST" ? route.request().postDataJSON() as { action?: string } : null;
      if (body?.action !== "export") return route.fallback();
      exports += 1;
      return route.fulfill({ json: { id: `job_export_${exports}`, status: "failed", result: null, error: { message: "The video could not be finished.", hint: "Your clips are fine. Try again in a minute." } } });
    });
    const monitor = page.locator(".editor-monitor"), before = (await monitor.boundingBox())!;
    await exportEditor(page);
    const notice = page.getByRole("alert").filter({ hasText: "The video could not be finished." });
    await expect(notice).toBeVisible();
    // One line of words and small buttons: the report's box is not in it.
    await expect(notice.getByRole("textbox")).toHaveCount(0);
    // It takes its own room, so none of it is over the picture.
    const line = (await notice.boundingBox())!, after = (await monitor.boundingBox())!;
    expect(line.y + line.height).toBeLessThanOrEqual(after.y + 1);
    expect(after.height).toBeLessThan(before.height);
    await snap(page, dir, info, "export-failed", false);
    await notice.getByRole("button", { name: "Report it" }).click();
    const sheet = page.getByRole("dialog", { name: "Report it" });
    await expect(sheet.getByRole("textbox")).toBeVisible();
    await snap(page, dir, info, "export-report", false);
    expect((await new AxeBuilder({ page }).include(".sheet").analyze()).violations).toEqual([]);
    await sheet.getByRole("button", { name: "Close" }).click();
    await notice.getByRole("button", { name: "Try again" }).click();
    await expect.poll(() => exports).toBe(2);
    await expect(notice).toBeVisible();
    await notice.getByRole("button", { name: "Dismiss" }).click();
    await expect(notice).toHaveCount(0);
    await expect.poll(async () => (await monitor.boundingBox())!.height).toBe(before.height);
  } finally { rmSync(scratch, { recursive: true, force: true }); }
});
