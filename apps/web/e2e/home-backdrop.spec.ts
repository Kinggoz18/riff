import { basename, join } from "node:path";
import Database from "better-sqlite3";
import { DEFAULT_HOME_BACKDROP, HOME_BACKDROPS, HOME_BACKDROP_KEY, type HomeBackdropId } from "../../../packages/core/src/home-backdrop";
import { expect, test, type Page } from "./test";

// Home's moving backgrounds: behind the page, never in the way, fitted to it on every screen, answering the mouse, still for reduced
// motion, and a still CSS picture without WebGL.

/** Saves the background as a service's admin does: the shared setting, which the free app has no screen for. Null clears it. */
function choose(id: HomeBackdropId | null) {
  const root = process.env.RIFF_DATA_DIR;
  if (!root || !basename(root).startsWith("riff-e2e-run-")) throw new Error("Choosing a background requires an isolated fake database.");
  const db = new Database(join(root, "riff.db"), { fileMustExist: true });
  try {
    if (id) db.prepare("INSERT INTO settings (key, value_json) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json").run(HOME_BACKDROP_KEY, JSON.stringify(id));
    else db.prepare("DELETE FROM settings WHERE key = ?").run(HOME_BACKDROP_KEY);
  } finally { db.close(); }
}

/** Opens Home and waits for its background to have drawn. */
async function openHome(page: Page) {
  await page.goto("/");
  const backdrop = page.locator(".home-backdrop");
  await expect(backdrop).toHaveAttribute("data-ready", "", { timeout: 15_000 });
  return backdrop;
}

/**
 * How much light falls on a band of the backdrop (from and to are shares of its width): how far its pixels are from the page's own
 * background on average, read from a picture of it. Light adds on a dark page and tints a light one; both count. With `pinkOnly`, how
 * much redder than green it is instead, which tells the pink light from the green one. With `down`, the band is a share of its height.
 */
async function lightOn(page: Page, from: number, to: number, pinkOnly = false, down = false): Promise<number> {
  const canvas = page.locator(".home-backdrop canvas");
  const png = (await canvas.screenshot({ animations: "disabled" })).toString("base64");
  return page.evaluate(async ({ png, from, to, pinkOnly, down }) => {
    const img = new Image();
    img.src = `data:image/png;base64,${png}`;
    await img.decode();
    const board = document.createElement("canvas");
    board.width = img.width; board.height = img.height;
    const pen = board.getContext("2d")!;
    pen.drawImage(img, 0, 0);
    const long = down ? img.height : img.width, start = Math.floor(long * from), size = Math.max(1, Math.floor(long * to) - start);
    const { data } = down ? pen.getImageData(0, start, img.width, size) : pen.getImageData(start, 0, size, img.height);
    const bg = (getComputedStyle(document.documentElement).getPropertyValue("--bg").trim().match(/[0-9a-f]{2}/gi) ?? []).map(v => parseInt(v, 16));
    let sum = 0;
    if (pinkOnly) for (let i = 0; i < data.length; i += 4) sum += data[i]! - data[i + 1]!;
    else for (let i = 0; i < data.length; i += 4) sum += Math.abs(data[i]! - bg[0]!) + Math.abs(data[i + 1]! - bg[1]!) + Math.abs(data[i + 2]! - bg[2]!);
    return sum / (data.length / 4);
  }, { png, from, to, pinkOnly, down });
}

test.beforeEach(async ({ page }) => {
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 } });
});
test.afterEach(() => choose(null));

test("Home shows the background that is chosen, and the first one until one is", async ({ page }) => {
  test.slow();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await expect(await openHome(page)).toHaveAttribute("data-scene", DEFAULT_HOME_BACKDROP);
  // The canvas alone: Home's own gradient and words would be in the picture either way.
  const looks = new Map<string, string>();
  for (const { id } of HOME_BACKDROPS) {
    choose(id);
    await expect(await openHome(page)).toHaveAttribute("data-scene", id);
    await page.addStyleTag({ content: ".home-start { visibility: hidden; }" });
    await page.waitForTimeout(1500);
    expect(await lightOn(page, 0, 1), `${id} draws something`).toBeGreaterThan(2);
    looks.set(id, (await page.locator(".home-backdrop canvas").screenshot({ animations: "disabled" })).toString("base64"));
  }
  expect(new Set(looks.values()).size).toBe(HOME_BACKDROPS.length);
  expect(errors).toEqual([]);
});

test("the background fits the screen it is on, turned or resized, and never widens the page", async ({ page }) => {
  for (const { id } of HOME_BACKDROPS) {
    choose(id);
    const backdrop = await openHome(page);
    for (const [width, height] of [[390, 844], [844, 390], [768, 1024], [1280, 640], [1920, 1080]] as const) {
      await page.setViewportSize({ width, height });
      // The canvas covers the stage and its picture keeps the stage's shape, so nothing is stretched.
      await expect.poll(() => backdrop.locator("canvas").evaluate((canvas: HTMLCanvasElement) => {
        const on = canvas.getBoundingClientRect(), stage = canvas.closest(".home-canvas")!.getBoundingClientRect();
        return Math.abs(on.width - stage.width) < 3 && Math.abs(on.height - stage.height) < 3 && Math.abs(canvas.width / canvas.height - on.width / on.height) < 0.02;
      }), { message: `${id} at ${width} x ${height}` }).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    }
  }
});

test("the iris is lit pink where the mouse is", async ({ page }) => {
  choose("iris");
  await openHome(page);
  await page.addStyleTag({ content: ".home-start { visibility: hidden; }" });
  const box = (await page.locator(".home-backdrop canvas").boundingBox())!;
  // The blades are at the sides of a wide screen, and above and below the words on a tall one.
  const down = box.height > box.width;
  const at = async (share: number) => {
    await page.mouse.move(box.x + box.width * (down ? 0.5 : share), box.y + box.height * (down ? share : 0.5), { steps: 6 });
    await page.waitForTimeout(4500);
    return { near: await lightOn(page, 0, 0.3, true, down), far: await lightOn(page, 0.7, 1, true, down) };
  };
  const first = await at(0.06), last = await at(0.94);
  expect(first.near).toBeGreaterThan(first.far);
  expect(last.far).toBeGreaterThan(last.near);
});

test("the background runs behind Home, takes no clicks and leaves the composer on top", async ({ page }) => {
  await page.goto("/");
  const backdrop = page.locator(".home-backdrop");
  await expect(backdrop).toHaveAttribute("data-ready", "", { timeout: 15_000 });
  await expect(backdrop).toHaveCSS("pointer-events", "none");
  const onTop = await page.locator(".home-composer").evaluate((composer) => {
    const box = composer.getBoundingClientRect();
    return Boolean(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)?.closest(".home-composer"));
  });
  expect(onTop).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // Only Home has it.
  await page.goto("/generate");
  await expect(page.locator(".home-backdrop")).toHaveCount(0);
});

test("the beam leans toward the mouse", async ({ page }) => {
  choose("beam");
  await page.goto("/");
  await expect(page.locator(".home-backdrop")).toHaveAttribute("data-ready", "", { timeout: 15_000 });
  // The backdrop alone: Home's content would sit in the picture either way.
  await page.addStyleTag({ content: ".home-start { visibility: hidden; }" });
  const box = (await page.locator(".home-backdrop canvas").boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.08, box.y + box.height * 0.85, { steps: 6 });
  await page.waitForTimeout(2500);
  const pointedLeft = await lightOn(page, 2 / 3, 1);
  await page.mouse.move(box.x + box.width * 0.92, box.y + box.height * 0.3, { steps: 6 });
  await page.waitForTimeout(2500);
  const pointedRight = await lightOn(page, 2 / 3, 1);
  expect(pointedRight).toBeGreaterThan(pointedLeft * 1.5);
});

test("reduced motion shows one still frame, and it does not follow the mouse", async ({ page }) => {
  await page.addInitScript(() => {
    const seen = window as unknown as { draws: number };
    seen.draws = 0;
    const draw = WebGLRenderingContext.prototype.drawArrays;
    WebGLRenderingContext.prototype.drawArrays = function (...args) { seen.draws++; draw.apply(this, args); };
  });
  const draws = () => page.evaluate(() => (window as unknown as { draws: number }).draws);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openHome(page);
  // The backdrop alone, once it has faded in: Home's words, such as a price that arrives late, would be in the picture.
  await page.addStyleTag({ content: ".home-start { visibility: hidden; }" });
  await expect(page.locator(".home-backdrop")).toHaveCSS("opacity", "1");
  await page.waitForTimeout(500);
  const canvas = page.locator(".home-backdrop canvas"), drawn = await draws(), first = await canvas.screenshot({ animations: "disabled" });
  expect(drawn).toBeGreaterThan(0);
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.9, box.y + box.height * 0.3, { steps: 6 });
  await page.waitForTimeout(1500);
  // Nothing is drawn again, and nothing visible changes. The browser itself may round a pixel a step or two differently when it
  // puts the page's layers together again, so the pictures are compared by eye's measure, not byte for byte.
  expect(await draws()).toBe(drawn);
  const apart = await page.evaluate(async (shots) => {
    const [a, b] = await Promise.all(shots.map(async (png) => {
      const img = new Image();
      img.src = `data:image/png;base64,${png}`;
      await img.decode();
      const board = document.createElement("canvas");
      board.width = img.width; board.height = img.height;
      const pen = board.getContext("2d")!;
      pen.drawImage(img, 0, 0);
      return pen.getImageData(0, 0, img.width, img.height).data;
    }));
    return a!.reduce((most, v, k) => Math.max(most, Math.abs(v - b![k]!)), 0);
  }, [first, await canvas.screenshot({ animations: "disabled" })].map((shot) => shot.toString("base64")));
  expect(apart).toBeLessThanOrEqual(3);
});

test("without WebGL Home shows a still picture of the same background", async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...rest: unknown[]) {
      return kind === "webgl" || kind === "webgl2" ? null : (original as (...args: unknown[]) => RenderingContext | null).call(this, kind, ...rest);
    } as typeof original;
  });
  const pictures = new Set<string>();
  for (const { id } of HOME_BACKDROPS) {
    choose(id);
    await page.goto("/");
    const backdrop = page.locator(".home-backdrop");
    await expect(backdrop).toHaveAttribute("data-still", "", { timeout: 15_000 });
    await expect(backdrop.locator("canvas")).toBeHidden();
    const picture = await backdrop.evaluate((el) => getComputedStyle(el, "::before").backgroundImage);
    expect(picture, id).toContain("gradient");
    pictures.add(picture);
  }
  expect(pictures.size).toBe(HOME_BACKDROPS.length);
});
