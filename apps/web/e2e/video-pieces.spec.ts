import { closeCreateInspector, createSection, createTakeMenu } from "./shot";
import { expect, test } from "./test";
import { recordedVideoBytes, recordedVideoUrl } from "../../../packages/core/src/provider/fake/recorded-video";

test("a source within the model limit is quoted as one request and generates", async ({ page }) => {
  test.setTimeout(180_000);
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, falKey: "fake-token", replicateKey: "fake-token", autoTagNewItems: false,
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

test("a source longer than the model accepts is refused before any spend", async ({ page }) => {
  test.setTimeout(120_000);
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, falKey: "fake-token", replicateKey: "fake-token", autoTagNewItems: false,
    modelRoles: { videoPreview: "fal:alibaba/wan-3.0/reference-to-video" } } });
  await page.goto("/generate");
  await page.getByLabel(/^prompt$/i).fill("A quiet empty room");
  await createSection(page, "Frames"); await createSection(page, "Advanced"); await createSection(page, "Shot");
  const quoted = page.waitForResponse(response => response.url().includes("/api/usage/estimate?") && Boolean(new URL(response.url()).searchParams.get("motionGuideAssetId")));
  await page.locator('input[type="file"][accept^="video/"]').setInputFiles({ name: "long.mp4", mimeType: "video/mp4", buffer: Buffer.from(recordedVideoBytes(recordedVideoUrl(20, false))!) });
  expect((await quoted).ok()).toBe(false);
  await expect(page.getByRole("button", { name: /^let it rip$/i })).toBeDisabled();
});
