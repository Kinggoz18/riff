import { test, expect } from "./test";
import { createOutput, openEditorExport, pickSelectValue } from "./shot";
import { seedEditorMedia } from "./editor-fixture";

async function setup(page: import("./test").Page) {
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, replicateKey: "fake-token", falKey: "fake-token" } });
  await page.request.put("/api/settings", { data: { modelRoles: {
    planner: "replicate:deepseek-ai/deepseek-v3.1", image: "replicate:bytedance/seedream-4.5", imageEdit: "replicate:bytedance/seedream-4.5",
    videoPreview: "fal:alibaba/wan-3.0/reference-to-video", videoFinal: "replicate:kwaivgi/kling-v3-omni-video", qaVision: "replicate:google/gemini-3-flash",
    describe: "replicate:google/gemini-3-flash", depth: "fal:fal-ai/depth-anything-video", segment: "fal:fal-ai/sam-3/video", stemSplit: "fal:fal-ai/demucs", upscale: "replicate:topazlabs/video-upscale",
  } } });
}

test("chosen native resolution is submitted and restored after reload", async ({ page }) => {
  await setup(page);
  await page.goto("/generate");
  await page.getByLabel(/^prompt$/i).fill("A dancer in a hallway");
  const output = await createOutput(page);
  await pickSelectValue(page, /native resolution/i, "720p");
  await output.getByRole("button", { name: "Done", exact: true }).click();
  const request = page.waitForRequest(r => r.url().endsWith("/api/jobs") && r.method() === "POST");
  await page.getByRole("button", { name: /^let it rip$/i }).click();
  const body = (await request).postDataJSON();
  expect(body.resolution).toBe("720p");
  await page.reload();
  await createOutput(page);
  await expect(page.getByRole("combobox", { name: /native resolution/i })).toContainText("720p");
});

test("Editor offers a delivery size that is not a generation setting", async ({ page }) => {
  await setup(page);
  await seedEditorMedia(page, false, 1);
  await page.goto("/editor");
  await expect(page.getByText("Delivery size", { exact: true })).toHaveCount(0);
  const output = await openEditorExport(page);
  await expect(output.getByText("Delivery size", { exact: true })).toBeVisible();
  await expect(output.getByRole("combobox", { name: /native resolution/i })).toHaveCount(0);
});
