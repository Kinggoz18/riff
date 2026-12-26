import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeCreateInspector, createSection, createTakeMenu, shotDir, snap } from "./shot";
import { expect, test } from "./test";
import { recordedVideoBytes, recordedVideoUrl } from "../../../packages/core/src/provider/fake/recorded-video";

const ffmpeg = [join(process.cwd(), "node_modules/ffmpeg-static/ffmpeg"), join(process.cwd(), "packages/local/node_modules/ffmpeg-static/ffmpeg")].find(existsSync) ?? "ffmpeg";

test("a source within the model limit is quoted as one request and generates", async ({ page }) => {
  test.setTimeout(180_000);
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, falKey: "fake-token", replicateKey: "fake-token", autoTagNewItems: false, qa: { autoReshoot: false, floor: 70, checkEveryDraft: false },
    modelRoles: { videoPreview: "fal:alibaba/wan-3.0/reference-to-video" } } });
  await page.goto("/generate");
  await page.getByLabel(/^prompt$/i).fill("A quiet empty room");
  await createSection(page, "Frames"); await createSection(page, "Advanced"); await createSection(page, "Shot");
  const quoted = page.waitForResponse(response => response.url().includes("/api/usage/estimate?") && Boolean(new URL(response.url()).searchParams.get("motionGuideAssetId")));
  await page.locator('input[type="file"][accept^="video/"]').setInputFiles({ name: "room.mp4", mimeType: "video/mp4", buffer: Buffer.from(recordedVideoBytes(recordedVideoUrl(12, false))!) });
  const quote = await (await quoted).json();
  expect(quote.review.durationSec).toBe(4);
  expect(quote.review.piecePlan).toBeUndefined();
  expect(quote.lines.filter((line: { label: string }) => line.label === "Draft")).toHaveLength(1);
  const submit = page.getByRole("button", { name: /^let it rip$/i });
  await expect(submit).toBeEnabled();
  const queued = page.waitForResponse(response => response.url().endsWith("/api/jobs") && response.request().method() === "POST");
  await closeCreateInspector(page);
  await submit.click();
  const response = await queued;
  expect(response.ok()).toBe(true);
  await expect(page.getByText("Ready", { exact: true })).toBeVisible({ timeout: 120_000 });
  const clip = (await createTakeMenu(page)).getByRole("link", { name: /^download$/i });
  expect((await page.request.get((await clip.getAttribute("href"))!)).ok()).toBe(true);
});

test("a source longer than the model accepts goes to one that takes it, and one too long for Riff says so and holds nothing up", async ({ page }, info) => {
  test.setTimeout(120_000);
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, falKey: "fake-token", replicateKey: "fake-token", autoTagNewItems: false,
    modelRoles: { videoPreview: "fal:alibaba/wan-3.0/reference-to-video" } } });
  await page.goto("/generate");
  await page.getByLabel(/^prompt$/i).fill("A quiet empty room");
  await createSection(page, "Frames"); await createSection(page, "Advanced"); await createSection(page, "Shot");
  const quoteOf = async (name: string, buffer: Buffer) => {
    const quoted = page.waitForResponse(response => response.url().includes("/api/usage/estimate?") && Boolean(new URL(response.url()).searchParams.get("motionGuideAssetId")), { timeout: 20_000 });
    await page.locator('input[type="file"][accept^="video/"]').setInputFiles({ name, mimeType: "video/mp4", buffer });
    return quoted;
  };
  const moved = await (await quoteOf("long.mp4", Buffer.from(recordedVideoBytes(recordedVideoUrl(20, false))!))).json();
  expect(moved.review.model).not.toContain("wan-3.0");
  // Said before Let it rip, in the line above the prompt, and gone with the clip.
  const said = page.getByRole("status").filter({ hasText: /^Wan 3\.0 takes clips up to 15 s and this one is 20 s, so this take uses HappyWan\.$/ });
  await expect(said).toHaveCount(1); await expect(page.getByRole("button", { name: /^let it rip$/i })).toBeEnabled();
  await closeCreateInspector(page); await expect(said).toBeInViewport();
  await snap(page, shotDir("video-pieces"), info, "another-model", false);
  await createSection(page, "Frames");
  await page.getByRole("button", { name: "Remove motion clip", exact: true }).click();
  await expect(said).toHaveCount(0);
  const scratch = mkdtempSync(join(tmpdir(), "riff-long-clip-"));
  try {
    const path = join(scratch, "far-too-long.mp4");
    const made = spawnSync(ffmpeg, ["-v", "error", "-f", "lavfi", "-i", "color=c=black:s=640x360:r=24:d=150", "-pix_fmt", "yuv420p", path]);
    expect(made.status, String(made.stderr)).toBe(0);
    await page.locator('input[type="file"][accept^="video/"]').setInputFiles({ name: "far-too-long.mp4", mimeType: "video/mp4", buffer: readFileSync(path) });
    await expect(page.getByRole("alert").filter({ hasText: "Video clips are limited to 80 seconds. Trim the clip before uploading it." })).toBeVisible({ timeout: 20_000 });
  } finally { rmSync(scratch, { recursive: true, force: true }); }
  // The clip was not kept, so the take can still be made without it.
  await expect(page.getByRole("button", { name: /^let it rip$/i })).toBeEnabled();
});
