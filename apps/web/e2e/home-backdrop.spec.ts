import { expect, test, type Page } from "./test";

// Home's projector beam: behind the page, never in the way, leaning toward the mouse, still for reduced motion, and a still CSS beam
// without WebGL.

/**
 * How much light falls on a band of the backdrop (from and to are shares of its width): how far its pixels are from the page's own
 * background on average, read from a picture of it. Light adds on a dark page and tints a light one; both count.
 */
async function lightOn(page: Page, from: number, to: number): Promise<number> {
  const canvas = page.locator(".home-backdrop canvas");
  const png = (await canvas.screenshot({ animations: "disabled" })).toString("base64");
  return page.evaluate(async ({ png, from, to }) => {
    const img = new Image();
    img.src = `data:image/png;base64,${png}`;
    await img.decode();
    const board = document.createElement("canvas");
    board.width = img.width; board.height = img.height;
    const pen = board.getContext("2d")!;
    pen.drawImage(img, 0, 0);
    const x = Math.floor(img.width * from), { data } = pen.getImageData(x, 0, Math.max(1, Math.floor(img.width * to) - x), img.height);
    const bg = (getComputedStyle(document.documentElement).getPropertyValue("--bg").trim().match(/[0-9a-f]{2}/gi) ?? []).map(v => parseInt(v, 16));
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) sum += Math.abs(data[i]! - bg[0]!) + Math.abs(data[i + 1]! - bg[1]!) + Math.abs(data[i + 2]! - bg[2]!);
    return sum / (data.length / 4);
  }, { png, from, to });
}

test.beforeEach(async ({ page }) => {
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 } });
});

test("the beam runs behind Home, takes no clicks and leaves the composer on top", async ({ page }) => {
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
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const canvas = page.locator(".home-backdrop canvas");
  await expect(page.locator(".home-backdrop")).toHaveAttribute("data-ready", "", { timeout: 15_000 });
  await page.waitForTimeout(2000);
  const first = await canvas.screenshot({ animations: "disabled" });
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.9, box.y + box.height * 0.3, { steps: 6 });
  await page.waitForTimeout(1500);
  expect((await canvas.screenshot({ animations: "disabled" })).equals(first)).toBe(true);
});

test("without WebGL Home shows a still picture of the beam", async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...rest: unknown[]) {
      return kind === "webgl" || kind === "webgl2" ? null : (original as (...args: unknown[]) => RenderingContext | null).call(this, kind, ...rest);
    } as typeof original;
  });
  await page.goto("/");
  const backdrop = page.locator(".home-backdrop");
  await expect(backdrop).toHaveAttribute("data-still", "", { timeout: 15_000 });
  await expect(backdrop.locator("canvas")).toBeHidden();
  expect(await backdrop.evaluate((el) => getComputedStyle(el, "::before").backgroundImage)).toContain("radial-gradient");
});
