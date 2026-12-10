import { draftOption } from "./planner-fixture";
import { expect, test, type Page } from "./test";
import AxeBuilder from "@axe-core/playwright";
import { seedEditorMedia } from "./editor-fixture";
import { createSection, pickSelect, pickSelectValue, shotDir, snap, openEditorControls, closeEditorControls, rip, editorClipMenu, openEditorAssets, openEditorExport, exportEditor, confirmCreate } from "./shot";

const dir = shotDir("editor");

const MEDIUM_ROLES = {
  planner: "replicate:deepseek-ai/deepseek-v3.1",
  image: "replicate:bytedance/seedream-4.5",
  imageEdit: "replicate:bytedance/seedream-4.5",
  videoPreview: "fal:alibaba/wan-3.0/reference-to-video",
  videoFinal: "replicate:kwaivgi/kling-v3-omni-video",
  qaVision: "replicate:google/gemini-3-flash",
  describe: "replicate:google/gemini-3-flash",
  depth: "fal:fal-ai/depth-anything-video",
  segment: "fal:fal-ai/sam-3/video",
  stemSplit: "fal:fal-ai/demucs",
  upscale: "replicate:topazlabs/video-upscale",
};

function backgroundAlpha(color: string): number {
  const rgba = color.match(/rgba\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*,\s*([\d.]+)\s*\)/i);
  if (rgba) return Number(rgba[1]);
  const slash = color.match(/\/\s*([\d.]+)\s*\)/);
  if (slash) return Number(slash[1]);
  return 1;
}

async function onboard(page: Page, keys: { replicateKey?: string; falKey?: string } = { replicateKey: "", falKey: "" }) {
  await page.request.put("/api/settings", {
    data: {
      onboarded: true,
      storage: { kind: "local", localDir: "files" },
      retentionDays: 14,
      budget: { perJobCalls: 8, perProjectCalls: 80, perJobRetries: 3, perProjectRetries: 24 },
      ...keys,
    },
  });
}

async function seedKeys(page: Page) {
  await onboard(page, { replicateKey: "fake-token", falKey: "fake-token" });
  await page.request.put("/api/settings", { data: { modelRoles: MEDIUM_ROLES } });
  await page.request.post("/api/planner", { data: { action: "reset" } });
}

async function seedPlayable(page: Page) {
  await onboard(page, { replicateKey: "fake-token", falKey: "fake-token" });
  await page.request.put("/api/settings", { data: { modelRoles: MEDIUM_ROLES } });
  await seedEditorMedia(page, false, 2);
}

async function seedShots(page: Page) {
  await seedKeys(page);
  await page.goto("/planner");
  await page.getByLabel(/^brief or script$/i).fill("[plan] A paper boat crosses a rainy city.");
  await rip(page);
  await expect(page.getByText(/^2 shots · \d/).first()).toBeVisible({ timeout: 60_000 });
  await page.getByRole("tab", { name: /^watch$/i }).click();
  await draftOption(page);
  await rip(page);
  await expect
    .poll(
      async () => {
        try {
          const res = await page.request.get("/api/editor");
          if (!res.ok()) return false;
          const data = (await res.json()) as { shots?: Array<{ assetId?: string | null }> };
          return data.shots?.some((shot) => Boolean(shot.assetId)) === true;
        } catch {
          return false;
        }
      },
      { timeout: 90_000 },
    )
    .toBe(true);
}

test("editor empty state", async ({ page }, info) => {
  await onboard(page);
  await page.request.post("/api/planner", { data: { action: "reset" } });
  await page.goto("/editor");
  await expect(page.getByRole("heading", { name: /^editor$/i })).toHaveClass(/sr-only/);
  await expect(page.getByText("Nothing in the edit yet.")).toBeVisible();
  // Adding asks where from first: this device, or what is already in Assets.
  await page.getByRole("button", { name: "Add clips or photos", exact: true }).click();
  const adding = page.getByRole("dialog", { name: "Add to your edit", exact: true });
  await expect(adding.getByRole("button", { name: "Upload from this device", exact: true })).toBeVisible();
  await expect(adding.getByRole("group", { name: "Media type" })).toBeVisible();
  await adding.getByRole("button", { name: "Close", exact: true }).click();
  await expect(adding).toBeHidden();
  await expect(page.getByRole("button", { name: "Export", exact: true })).toBeDisabled();
  await snap(page, dir, info, "editor-empty", false);
  await page.getByRole("button", { name: "Editor menu", exact: true }).click();
  const menu = page.getByRole("menu", { name: "Editor menu", exact: true });
  await expect(menu.getByRole("menuitem", { name: /^open planner$/i })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: /^open create$/i })).toBeVisible();
});

test("Editor keeps the frame while the edit loads or fails to load", async ({ page }, info) => {
  await onboard(page);
  let release = () => {};
  const blocked = new Promise<void>(resolve => { release = resolve; });
  await page.route(/\/api\/editor(?:\?|$)/, async route => {
    await blocked;
    await route.fulfill({ status: 503, json: { message: "Edit unavailable" } });
  });
  // The page renders its first view from the server when it can read one; a project it cannot read leaves the read to the Editor,
  // which is where loading and failing show.
  await page.goto("/editor?project=prj_unread");
  try {
    await expect(page.getByText("Loading edit…", { exact: true })).toBeVisible();
    await expect(page.locator(".kit-canvas-header")).toHaveCount(1);
    await snap(page, dir, info, "editor-loading", false);
  } finally {
    release();
  }
  await expect(page.getByRole("region", { name: "Program monitor", exact: true }).getByRole("alert")).toContainText("The edit could not be loaded.");
  await expect(page.getByRole("button", { name: "Export", exact: true })).toBeDisabled();
  await snap(page, dir, info, "editor-error", false);
});

test("Editor uses the kit and removes the toolbar, headings, chip tabs and inline trims", async ({ page }, info) => {
  test.setTimeout(120_000);
  await onboard(page);
  await seedEditorMedia(page, true);
  await page.goto("/editor");
  await page.locator(".editor-v3.editor-ready").waitFor();
  await expect(page.locator(".kit-canvas-header")).toHaveCount(1);
  await expect(page.locator(".kit-canvas-header .btn-primary")).toHaveText("Export");
  await expect(page.locator(".editor-bar, .editor-inspector-tabs, .timeline-commands, .timeline-exact, main [data-delivery-control], main [data-finish-control]")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /^(preview|timeline)$/i })).toHaveCount(0);
  const timeline = page.locator(".kit-dock-timeline");
  expect(Math.round((await timeline.boundingBox())!.height)).toBe(240);
  const tools = page.getByRole("toolbar", { name: "Timeline tools", exact: true });
  await expect(tools).toBeVisible();
  expect(Math.round((await tools.boundingBox())!.height)).toBe(40);
  expect(Math.round((await page.locator(".timeline-track-label").first().boundingBox())!.width)).toBe(120);
  await expect(page.getByRole("list", { name: "Sound track", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Move earlier", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save trimmed clip to Assets", exact: true })).toHaveCount(0);
  await expect(page.getByLabel("In", { exact: true })).toHaveCount(0);
  await expect.poll(() => page.locator(".editor-monitor video").evaluate((video: HTMLVideoElement) => video.readyState)).toBeGreaterThanOrEqual(3);
  await snap(page, dir, info, "editor-v3-populated", false);
  await openEditorControls(page, "Clip");
  await expect(page.getByLabel("In", { exact: true })).toBeVisible();
  const issues = await new AxeBuilder({ page }).withRules(["color-contrast", "button-name", "label"]).analyze();
  expect(issues.violations, JSON.stringify(issues.violations, null, 2)).toEqual([]);
  await snap(page, dir, info, "editor-v3-inspector", false);
  const assets = await openEditorAssets(page);
  await expect(assets.getByRole("button", { name: "Import clips or photos", exact: true })).toBeVisible();
  await assets.getByRole("button", { name: "Video", exact: true }).click();
  // The three seeded clips, and only clips: clips made elsewhere in the same data folder (a cutout, say) may be listed too.
  for (const name of ["Stage", "Close-up", "Final card"]) await expect(assets.getByRole("button", { name: `Add clip · ${name}`, exact: true })).toBeVisible();
  await expect(assets.locator(".kit-card").filter({ hasNot: page.getByRole("button", { name: /^Add clip · / }) })).toHaveCount(0);
  await page.waitForFunction(() => [...document.querySelectorAll<HTMLVideoElement>(".editor-bin video")].every(video => video.readyState >= 2));
  await snap(page, dir, info, "editor-v3-assets", false);
  await assets.getByRole("button", { name: "Audio", exact: true }).click();
  // Each run seeds the sound again into the same data folder, so it may be listed more than once.
  await expect(assets.getByRole("button", { name: /Add sound · Studio bed/ }).first()).toBeVisible();
  await assets.getByRole("button", { name: "Close project pane", exact: true }).click();
  await page.getByRole("button", { name: "Editor menu", exact: true }).click();
  await page.getByRole("menuitemcheckbox", { name: "Safe-area guides", exact: true }).click();
  await expect(page.locator(".editor-monitor")).toHaveAttribute("data-guides", "true");
});

test("space toggles play", async ({ page }, info) => {
  test.setTimeout(120_000);
  await seedPlayable(page);
  await page.goto("/editor");
  await expect(page.getByRole("button", { name: /^play$/i })).toBeVisible({ timeout: 60_000 });
  await expect(page.locator(".btn-primary")).toHaveCount(1);
  await expect(page.locator(".btn-primary")).toHaveText(/export/i);
  await openEditorControls(page, "Review");
  await expect(page.getByRole("button", { name: /^reshoot$/i })).not.toHaveClass(/btn-primary/);
  await closeEditorControls(page);
  await page.locator(".editor-monitor").focus();
  await page.keyboard.press("Space");
  await expect(page.getByRole("button", { name: /^pause$/i })).toBeVisible();
  await page.keyboard.press("Space");
  await expect(page.getByRole("button", { name: /^play$/i })).toBeVisible();
  const picture = await page.locator(".editor-picture").boundingBox();
  expect(picture?.height).toBeGreaterThanOrEqual(160);
  if (info.project.name === "desktop") {
    const timeline = await page.locator(".editor-timeline").boundingBox();
    expect(timeline!.y + timeline!.height).toBeLessThanOrEqual(page.viewportSize()!.height);
  }
  await snap(page, dir, info, "editor-player");
});

test("Space pressed at a cut, as the next clip starts, still pauses", async ({ page }) => {
  test.setTimeout(180_000);
  await onboard(page);
  await page.request.post("/api/planner", { data: { action: "reset" } });
  const { spawnSync } = await import("node:child_process");
  const { mkdtempSync, existsSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const ffmpeg = [join(process.cwd(), "node_modules/ffmpeg-static/ffmpeg"), join(process.cwd(), "packages/local/node_modules/ffmpeg-static/ffmpeg")].find(existsSync) ?? "ffmpeg";
  const scratch = mkdtempSync(join(tmpdir(), "riff-cut-space-"));
  const clips = ["First", "Second"].map((name, i) => {
    const path = join(scratch, `${name}.mp4`);
    expect(spawnSync(ffmpeg, ["-y", "-f", "lavfi", "-i", `${i ? "smptebars" : "testsrc2"}=d=2:s=320x180:r=25`, "-pix_fmt", "yuv420p", path]).status).toBe(0);
    return path;
  });
  await page.goto("/editor");
  await page.getByRole("button", { name: "Add clips or photos", exact: true }).click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("dialog", { name: "Add to your edit", exact: true }).getByRole("button", { name: "Upload from this device", exact: true }).click();
  await (await chooser).setFiles(clips);
  await expect(page.locator(".timeline-block")).toHaveCount(2, { timeout: 30_000 });
  // The next clip's own "play" arrives after the press that paused it; the press must win, at and around the cut.
  for (const at of [1950, 2000, 2000, 2050]) {
    await page.locator(".timeline-block").first().click();
    await expect(page.getByRole("button", { name: /^play$/i })).toBeVisible();
    await page.locator(".editor-monitor").focus();
    await page.keyboard.press("Space");
    await expect(page.getByRole("button", { name: /^pause$/i })).toBeVisible();
    await page.waitForTimeout(at);
    await page.keyboard.press("Space");
    await expect(page.getByRole("button", { name: /^play$/i })).toBeVisible();
    await page.waitForTimeout(800);
    await expect(page.getByRole("button", { name: /^play$/i }), `still paused after a press ${at} ms in`).toBeVisible();
    expect(await page.locator(".editor-monitor video").evaluate((video: HTMLVideoElement) => video.paused)).toBe(true);
  }
});

test("Play advances the picture, a click on the ruler seeks, and dragging the playhead scrubs with the frame following", async ({ page }, info) => {
  test.setTimeout(120_000);
  await seedPlayable(page);
  await page.goto("/editor");
  const video = page.locator(".editor-monitor video");
  const time = () => video.evaluate(el => (el as HTMLVideoElement).currentTime);
  await page.waitForFunction(() => (document.querySelector(".editor-monitor video") as HTMLVideoElement | null)?.readyState === 4, null, { timeout: 60_000 });
  // Play: the picture's own clock moves, and Pause stops it.
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(time, { timeout: 10_000 }).toBeGreaterThan(0.4);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  const paused = await time(); await page.waitForTimeout(400); expect(await time()).toBeCloseTo(paused, 1);
  // A click on the ruler seeks there, on a frame of the cut.
  const slider = page.getByRole("slider", { name: "Sequence playhead", exact: true });
  const ruler = page.locator("[data-timeline-ruler]"); const box = (await ruler.boundingBox())!;
  const total = Number(await slider.getAttribute("max"));
  await ruler.click({ position: { x: box.width * 0.25, y: box.height / 2 } });
  await expect.poll(async () => Math.abs(Number(await slider.inputValue()) - total * 0.25)).toBeLessThan(total / 50);
  const value = Number(await slider.inputValue()); const frame = 1000 / 30;
  expect(Math.abs(value - Math.round(value / frame) * frame)).toBeLessThanOrEqual(1);
  // Press on the playhead and drag: while the button is still down, the playhead and the picture follow the pointer.
  const grip = page.locator("[data-playhead-grip]"); const at = (await grip.boundingBox())!;
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2); await page.mouse.down();
  for (let step = 1; step <= 8; step++) await page.mouse.move(at.x + at.width / 2 - box.width * 0.2 * step / 8, at.y + at.height / 2);
  await expect.poll(async () => Number(await slider.inputValue())).toBeLessThan(total * 0.1);
  await expect.poll(time).toBeLessThan(total * 0.1 / 1000 + 0.2);
  await page.mouse.up();
  // The keyboard steps one frame at a time.
  await slider.focus(); const before = Number(await slider.inputValue()); await page.keyboard.press("ArrowRight");
  await expect.poll(async () => Number(await slider.inputValue()) - before).toBeGreaterThan(30);
  await snap(page, dir, info, "editor-scrub");
});

test("while the clip plays, the drawn playhead keeps up with the picture, frame by frame", async ({ page }) => {
  test.setTimeout(120_000);
  await seedPlayable(page);
  await page.goto("/editor");
  await page.waitForFunction(() => (document.querySelector(".editor-monitor video") as HTMLVideoElement | null)?.readyState === 4, null, { timeout: 60_000 });
  const total = Number(await page.getByRole("slider", { name: "Sequence playhead", exact: true }).getAttribute("max"));
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => page.locator(".editor-monitor video").evaluate(el => (el as HTMLVideoElement).currentTime), { timeout: 10_000 }).toBeGreaterThan(0.2);
  // Over about a second of playback, where the playhead is drawn against where the picture is, on each screen frame.
  const gaps = await page.evaluate(async (totalMs) => {
    const out: number[] = [];
    const video = document.querySelector(".editor-monitor video") as HTMLVideoElement;
    const ruler = document.querySelector("[data-timeline-ruler]")!.getBoundingClientRect();
    const head = document.querySelector(".timeline-playhead")!;
    for (let i = 0; i < 60; i++) {
      await new Promise(r => requestAnimationFrame(r));
      if (video.paused) break;
      const drawnMs = (head.getBoundingClientRect().left + 1 - ruler.left) / ruler.width * totalMs;
      out.push(Math.abs(drawnMs - video.currentTime * 1000));
    }
    return out;
  }, total);
  expect(gaps.length).toBeGreaterThan(20);
  // A few frames behind at most; the old 80 ms slide, restarted on every frame, left it hundreds of milliseconds behind.
  expect(Math.max(...gaps.slice(5))).toBeLessThan(120);
});

test("the clip still plays when its file comes from a storage link on another host that sends no CORS headers", async ({ page }) => {
  test.setTimeout(120_000);
  await seedPlayable(page);
  // As on Riff Online: the media route answers with a link on another origin (this same server under its other host name),
  // which sends no CORS headers.
  await page.route("**/api/media/**", async route => {
    const url = new URL(route.request().url());
    if (url.searchParams.has("stream") || url.searchParams.has("poster") || url.searchParams.has("download")) return route.continue();
    const other = url.hostname === "localhost" ? "127.0.0.1" : "localhost";
    return route.fulfill({ status: 302, headers: { location: `${url.protocol}//${other}:${url.port}${url.pathname}?stream=1` } });
  });
  await page.goto("/editor");
  const video = page.locator(".editor-monitor video");
  await expect(video).not.toHaveAttribute("crossorigin", /.*/);
  await page.waitForFunction(() => ((document.querySelector(".editor-monitor video") as HTMLVideoElement | null)?.readyState ?? 0) >= 3, null, { timeout: 60_000 });
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).currentTime), { timeout: 10_000 }).toBeGreaterThan(0.4);
});

for (const width of [1440, 375]) {
  test(`at ${width} px a pointer reaches Add clip on a media card, and its preview icon opens the preview`, async ({ page }) => {
    test.setTimeout(120_000);
    await seedPlayable(page);
    await page.setViewportSize({ width, height: width < 600 ? 812 : 900 });
    await page.goto("/editor");
    await expect(page.locator(".timeline-block")).toHaveCount(2, { timeout: 60_000 });
    const pane = await openEditorAssets(page);
    // A real click, which fails if anything sits over the button.
    await pane.getByRole("button", { name: /^Add clip · /, exact: false }).first().click();
    await expect(page.locator(".timeline-block")).toHaveCount(3);
    const panel = await openEditorAssets(page);
    await panel.getByRole("button", { name: /^Preview / }).first().click();
    await expect(page.getByRole("dialog").last()).toBeVisible();
  });
}

test("j selects the next shot", async ({ page }, info) => {
  test.setTimeout(120_000);
  await seedPlayable(page);
  await page.goto("/editor");
  const blocks = page.locator(".timeline-block");
  await expect(blocks).toHaveCount(2, { timeout: 60_000 });
  await expect(blocks.nth(0)).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("j");
  await expect(blocks.nth(1)).toHaveAttribute("aria-pressed", "true");
  await snap(page, dir, info, "editor-next-shot");
});

test("player issues a range request", async ({ page }) => {
  test.setTimeout(120_000);
  await seedPlayable(page);
  await page.goto("/editor");
  const video = page.locator(".editor-monitor video");
  await expect(video).toBeVisible({ timeout: 60_000 });
  await page.waitForFunction(() => {
    const el = document.querySelector("video");
    return Boolean(el && el.readyState >= 1 && el.currentSrc);
  });
  const src = await video.getAttribute("src");
  expect(src).toBeTruthy();
  const ranged = await page.request.get(src ?? "", { headers: { Range: "bytes=0-1023" } });
  expect(ranged.status()).toBe(206);
  expect(ranged.headers()["content-range"] ?? "").toMatch(/^bytes 0-1023\//);
  await page.waitForFunction(() => {
    const el = document.querySelector("video");
    return Boolean(el && el.readyState >= 3);
  });
  const t0 = Date.now();
  await page.keyboard.press("Space");
  await page.waitForFunction(() => {
    const el = document.querySelector("video");
    return Boolean(el && !el.paused);
  });
  expect(Date.now() - t0).toBeLessThan(1000);
});

test("export is the only primary", async ({ page }, info) => {
  test.setTimeout(120_000);
  await seedPlayable(page);
  await page.goto("/editor");
  await expect(page.getByRole("button", { name: /^export/i })).toBeVisible({ timeout: 60_000 });
  await expect(page.locator(".btn-primary")).toHaveCount(1);
  await expect(page.locator(".btn-primary")).toHaveText(/^export/i);
  await openEditorControls(page, "Generation");
  const chip = page.getByRole("button", { name: /^orbit left$/i });
  if (await chip.count()) {
    await chip.scrollIntoViewIfNeeded();
    if ((await chip.getAttribute("aria-pressed")) !== "true") await chip.click();
    await expect(chip).toHaveAttribute("aria-pressed", "true");
    const color = await chip.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(backgroundAlpha(color)).toBeLessThan(0.2);
  }
  await snap(page, dir, info, "editor-export");
});

test("save trimmed clip to library", async ({ page }, info) => {
  test.setTimeout(120_000);
  await seedPlayable(page);
  await page.goto("/editor");
  await openEditorControls(page, "Clip");
  await expect(page.getByLabel(/^in$/i)).toBeVisible();
  await expect(page.getByLabel(/^out$/i)).toBeVisible();
  const clipName = `Rain gutter ${Date.now()}`;
  await (await editorClipMenu(page)).getByRole("menuitem", { name: "Save trimmed clip to Assets", exact: true }).click();
  await page.getByLabel(/^clip name$/i).fill(clipName);
  await page.getByRole("dialog", { name: "Save trimmed clip", exact: true }).getByRole("button", { name: "Save", exact: true }).click();
  await expect
    .poll(
      async () => {
        const res = await page.request.get("/api/library/clips");
        const data = (await res.json()) as { items?: Array<{ name?: string }> };
        return data.items?.some((row) => row.name === clipName) === true;
      },
      { timeout: 60_000 },
    )
    .toBe(true);
  await page.goto("/generate?section=motion");
  await createSection(page, "Frames");
  await pickSelect(page, /^motion clip$/i, new RegExp(`^${clipName}$`));
  await expect(page.getByRole("combobox", { name: "Motion clip", exact: true })).toContainText(clipName);
  await expect(page.getByLabel(/^in$/i)).toHaveCount(0);
  await snap(page, dir, info, "editor-save-clip");
});

test("reshoot sends the mark-up frame", async ({ page }) => {
  test.setTimeout(180_000);
  await seedShots(page);
  await page.goto("/editor");
  await expect(page.getByRole("button", { name: /^play$/i })).toBeVisible({ timeout: 60_000 });
  await openEditorControls(page, "Review");
  await page.getByRole("button", { name: /^mark up$/i }).click();
  await page.getByRole("button", { name: /^arrow$/i }).click();
  await closeEditorControls(page);
  const canvas = page.locator("canvas");
  await expect(canvas).toBeVisible();
  const box = await canvas.boundingBox();
  expect(box).toBeTruthy();
  await page.mouse.move(box!.x + 24, box!.y + 24);
  await page.mouse.down();
  await page.mouse.move(box!.x + 120, box!.y + 80);
  await page.mouse.up();
  await openEditorControls(page, "Review");
  await page.getByRole("button", { name: /^save mark-up$/i }).click();
  await page.getByRole("button", { name: /^reshoot$/i }).click();
  await confirmCreate(page);
  await expect
    .poll(
      async () => {
        const res = await page.request.get("/api/editor");
        const data = (await res.json()) as {
          jobs?: Array<{ kind?: string; payload?: { startImageAssetId?: string | null } }>;
        };
        return data.jobs?.some((job) => job.kind === "video" && Boolean(job.payload?.startImageAssetId)) === true;
      },
      { timeout: 60_000 },
    )
    .toBe(true);
});

test("two-shot playback crosses the cut", async ({ page }) => {
  test.setTimeout(180_000);
  await seedPlayable(page);
  await expect
    .poll(
      async () => {
        const res = await page.request.get("/api/editor");
        const data = (await res.json()) as {
          shots?: Array<{ assetId?: string | null; missing?: boolean; block?: string }>;
        };
        return (
          data.shots?.length === 2 &&
          data.shots.every((shot) => Boolean(shot.assetId) && shot.missing !== true && shot.block !== "generating" && shot.block !== "queued")
        );
      },
      { timeout: 90_000 },
    )
    .toBe(true);
  await page.goto("/editor");
  const blocks = page.locator(".timeline-block");
  await expect(blocks).toHaveCount(2, { timeout: 60_000 });
  await expect(blocks.nth(0)).toHaveAttribute("aria-pressed", "true");
  const video = page.locator(".editor-monitor video");
  await expect(video).toBeVisible();
  await page.waitForFunction(() => {
    const el = document.querySelector("video");
    return Boolean(el && el.readyState >= 3 && Number.isFinite(el.duration) && el.duration > 0);
  });
  await page.getByRole("button", { name: /^play$/i }).click();
  await expect(page.getByRole("button", { name: /^pause$/i })).toBeVisible();
  await video.evaluate((el) => {
    const node = el as HTMLVideoElement;
    node.currentTime = Math.max(0, node.duration - 0.05);
  });
  await expect(blocks.nth(1)).toHaveAttribute("aria-pressed", "true", { timeout: 15_000 });
});

test("export finishes with a downloadable nonempty file matching trims/audio", async ({ page }) => {
  test.setTimeout(180_000);
  await seedPlayable(page);
  await page.goto("/editor");
  await expect(page.getByRole("button", { name: /^export$/i })).toBeVisible({ timeout: 60_000 });
  await exportEditor(page);
  const download = page.getByRole("link", { name: /^download$/i });
  await expect(download).toBeVisible({ timeout: 90_000 });
  const href = await download.getAttribute("href");
  expect(href).toBeTruthy();
  const res = await page.request.get(href!);
  expect(res.ok()).toBe(true);
  expect((await res.body()).byteLength).toBeGreaterThan(1000);
});

test("Finish stays Off by default, offers its steps, and sends the choice with Export", async ({ page }) => {
  test.setTimeout(180_000);
  await seedPlayable(page);
  await page.goto("/editor");
  const confirm = await openEditorExport(page);
  const control = confirm.locator("[data-finish-control]");
  await expect(control.getByRole("combobox", { name: /^finish$/i })).toContainText(/off/i);
  await control.getByText(/^advanced$/i).click();
  await expect(control.getByRole("checkbox")).toHaveCount(5);
  await expect(control.getByRole("checkbox", { name: /even out loudness/i })).not.toBeChecked();
  await pickSelect(page, /^finish$/i, /^natural$/i);
  await expect(control.getByRole("checkbox", { name: /even out loudness/i })).toBeChecked();
  await control.getByRole("checkbox", { name: /fine grain/i }).uncheck();
  await expect(confirm.locator(".btn-primary")).toHaveCount(1);
  const [request] = await Promise.all([
    page.waitForRequest(req => req.url().endsWith("/api/editor") && req.method() === "POST" && String(req.postData()).includes('"export"'), { timeout: 15_000 }),
    confirm.getByRole("button", { name: /^export video$/i }).click(),
  ]);
  expect(request.postDataJSON()).toMatchObject({ action: "export", finish: { mode: "natural", steps: { grain: false } } });
  await expect(page.getByRole("link", { name: /^download$/i })).toBeVisible({ timeout: 120_000 });
});

test("only one Import clips button is visible at a time at every desktop width", async ({ page }) => {
  test.setTimeout(120_000);
  await seedPlayable(page);
  for (const width of [1024, 1440, 1700]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/editor");
    await expect(page.getByRole("button", { name: /^export$/i })).toBeVisible({ timeout: 60_000 });
    const buttons = page.getByRole("button", { name: /^import clips or photos$/i });
    let visible = 0;
    for (let i = 0; i < await buttons.count(); i++) if (await buttons.nth(i).isVisible()) visible += 1;
    expect(visible, `visible Import clips buttons at ${width}px`).toBeLessThanOrEqual(1);
  }
});

test("an uploaded sound goes on the sound track and the export carries it", async ({ page }) => {
  test.setTimeout(180_000);
  await seedPlayable(page);
  const rate = 8000, data = Buffer.alloc(rate * 2);
  for (let i = 0; i < data.length; i++) data[i] = Math.floor(i / 16) % 2 ? 150 : 106;
  const head = Buffer.alloc(44);
  head.write("RIFF", 0); head.writeUInt32LE(36 + data.length, 4); head.write("WAVEfmt ", 8); head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate, 28);
  head.writeUInt16LE(1, 32); head.writeUInt16LE(8, 34); head.write("data", 36); head.writeUInt32LE(data.length, 40);
  const up = await page.request.post("/api/uploads", { multipart: { file: { name: "Bed.wav", mimeType: "audio/wav", buffer: Buffer.concat([head, data]) } } });
  expect(up.ok()).toBe(true);
  const { assetId: soundId } = (await up.json()) as { assetId: string };
  await page.goto("/editor");
  await expect(page.getByRole("button", { name: /^export$/i })).toBeVisible({ timeout: 60_000 });
  await openEditorControls(page, "Tracks");
  // The list asks for a sound rather than starting on one, and adding waits for the choice.
  await expect(page.locator("#track-sound [data-select-prompt]")).toHaveText("Choose an uploaded sound…");
  await expect(page.getByRole("button", { name: /^add uploaded sound$/i })).toBeDisabled();
  await pickSelectValue(page, /^Uploaded sound to add$/, soundId);
  await page.getByRole("button", { name: /^add uploaded sound$/i }).click();
  // A row on the sound track, not just the name in the picker: the add must have been saved.
  await expect(page.getByText(/^Sound · Bed/)).toBeVisible({ timeout: 15_000 });
  await closeEditorControls(page);
  await exportEditor(page);
  const download = page.getByRole("link", { name: /^download$/i });
  await expect(download).toBeVisible({ timeout: 120_000 });
  const res = await page.request.get((await download.getAttribute("href"))!);
  expect(res.ok()).toBe(true);
  expect((await res.body()).byteLength).toBeGreaterThan(1000);
});

test("a photo goes on the timeline, holds for the time set, and the export carries it", async ({ page }, info) => {
  test.setTimeout(180_000);
  await seedPlayable(page);
  await page.goto("/editor");
  await expect(page.getByRole("button", { name: /^export$/i })).toBeVisible({ timeout: 60_000 });
  const { default: sharp } = await import("sharp");
  const png = await sharp({ create: { width: 320, height: 180, channels: 3, background: "#2050d0" } }).png().toBuffer();
  await page.locator('input[aria-label="Import clips or photos"]').setInputFiles({ name: "Poster.png", mimeType: "image/png", buffer: png });
  await expect(page.locator("[data-timeline-still]")).toHaveCount(1, { timeout: 30_000 });
  await expect(page.locator("[data-editor-still]")).toBeVisible();
  // Kept in Assets under its own name, like an imported clip, so the Editor's lists offer it too.
  const photoId = ((await (await page.request.get("/api/editor")).json()) as { shots: Array<{ media?: string; assetId: string }> }).shots.find(shot => shot.media === "still")!.assetId;
  await expect.poll(async () => (((await (await page.request.get("/api/library/collection?filter=stills")).json()) as { items: Array<{ name: string; assetIds: string[] }> }).items)
    .some(row => row.name === "Poster" && row.assetIds.includes(photoId))).toBe(true);
  // A photo's own tools: how long it holds, Improve and Remove background; generative edits are for clips.
  await openEditorControls(page, "Photo");
  const hold = page.getByLabel("Holds for (s)", { exact: true });
  await expect(hold).toHaveValue("3");
  await expect(page.getByRole("button", { name: "Remove background", exact: true })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Improve this picture", exact: true })).toBeEnabled();
  await hold.fill("2"); await hold.press("Enter");
  type Shots = { shots: Array<{ media?: string; trimInMs: number; trimOutMs: number | null; durationMs: number; effects?: { speed?: number } }> };
  const played = (shot: Shots["shots"][number]) => ((shot.trimOutMs ?? shot.durationMs) - shot.trimInMs) / (shot.effects?.speed || 1);
  await expect.poll(async () => { const data = await (await page.request.get("/api/editor")).json() as Shots; const still = data.shots.find(shot => shot.media === "still"); return still ? played(still) : 0; }).toBe(2000);
  await snap(page, dir, info, "editor-photo", false);
  // Exported as a picture, not a video: Export opens on Picture for it, with a size of its own.
  await page.getByRole("button", { name: "Export as a picture", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Export edit", exact: true });
  await expect(sheet.getByRole("radio", { name: "Picture", exact: true })).toBeChecked();
  await pickSelect(page, /^Picture size$/, /^Square/);
  await snap(page, dir, info, "export-picture", false);
  await sheet.getByRole("button", { name: "Save picture", exact: true }).click();
  const savedLine = sheet.locator("[data-picture-saved]");
  await expect(savedLine).toContainText("Saved as Poster edited", { timeout: 30_000 });
  await expect(savedLine.getByRole("link", { name: "Download", exact: true })).toBeVisible();
  const savedId = new URL((await savedLine.getByRole("link", { name: "See it in Assets" }).getAttribute("href"))!, page.url()).searchParams.get("id")!;
  const savedPicture = await page.request.get(`/api/media/${savedId}`);
  expect(savedPicture.ok()).toBe(true);
  expect(await sharp(await savedPicture.body()).metadata()).toMatchObject({ width: 1080, height: 1080, format: "png" });
  // The same sheet still makes the film.
  await sheet.getByRole("radio", { name: "Video", exact: true }).check();
  await expect(sheet.getByRole("button", { name: "Export video", exact: true })).toBeVisible();
  await sheet.getByRole("button", { name: "Cancel", exact: true }).click();
  await closeEditorControls(page);
  await expect(page.getByRole("button", { name: "Generative edits", exact: true })).toBeDisabled();
  const expected = ((await (await page.request.get("/api/editor")).json()) as Shots).shots.reduce((sum, shot) => sum + played(shot), 0) / 1000;
  await exportEditor(page);
  const download = page.getByRole("link", { name: /^download$/i });
  await expect(download).toBeVisible({ timeout: 120_000 });
  const res = await page.request.get((await download.getAttribute("href"))!);
  expect(res.ok()).toBe(true);
  const { mkdtempSync, writeFileSync, rmSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const { spawnSync } = await import("node:child_process");
  const { default: ffprobe } = await import("ffprobe-static");
  const scratch = mkdtempSync(join(tmpdir(), "riff-photo-export-"));
  try {
    const file = join(scratch, "export.mp4");
    writeFileSync(file, await res.body());
    const length = Number(spawnSync(ffprobe.path, ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], { encoding: "utf8" }).stdout.trim());
    expect(Math.abs(length - expected)).toBeLessThan(0.3);
  } finally { rmSync(scratch, { recursive: true, force: true }); }
});

test("compare shows two variants", async ({ page }) => {
  test.setTimeout(180_000);
  await seedShots(page);
  await page.goto("/editor");
  await openEditorControls(page, "Review");
  await expect(page.getByRole("button", { name: /^reshoot$/i })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("button", { name: /^compare$/i })).toHaveCount(0);
  await page.getByRole("button", { name: /^reshoot$/i }).click();
  await confirmCreate(page);
  await expect
    .poll(
      async () => {
        const res = await page.request.get("/api/editor");
        const data = (await res.json()) as { shots?: Array<{ takes?: unknown[] }> };
        return (data.shots?.[0]?.takes?.length ?? 0) >= 2;
      },
      { timeout: 90_000 },
    )
    .toBe(true);
  await page.reload();
  await openEditorControls(page, "Review");
  await page.getByRole("button", { name: /^compare$/i }).click();
  await closeEditorControls(page);
  await expect(page).toHaveURL(/review=side/);
  await expect(page.locator(".editor-monitor video")).toHaveCount(2);
});
