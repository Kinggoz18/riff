import { expect, test } from "./test";

// Home's projector beam: behind the page, never in the way, still for reduced motion, and a still CSS beam without WebGL.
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

test("reduced motion shows one still frame", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const canvas = page.locator(".home-backdrop canvas");
  await expect(page.locator(".home-backdrop")).toHaveAttribute("data-ready", "", { timeout: 15_000 });
  await page.waitForTimeout(2000);
  const first = await canvas.screenshot({ animations: "disabled" });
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
