import { draftOption } from "./planner-fixture";
import { closeInspector, rip, exportEditor, openPlanTools, openReview, openEditorControls } from "./shot";
import { expect, test } from "./test";

const ROLES = {
  planner: "replicate:deepseek-ai/deepseek-v3.1", image: "replicate:bytedance/seedream-4.5", imageEdit: "replicate:bytedance/seedream-4.5",
  videoPreview: "fal:alibaba/wan-3.0/reference-to-video", videoFinal: "replicate:kwaivgi/kling-v3-omni-video",
  qaVision: "replicate:google/gemini-3-flash", describe: "replicate:google/gemini-3-flash",
  depth: "fal:fal-ai/depth-anything-video", segment: "fal:fal-ai/sam-3/video", stemSplit: "fal:fal-ai/demucs", upscale: "replicate:topazlabs/video-upscale",
};

test("idea to drafts, Planner review, Editor trim and export stay one connected project", async ({ page }) => {
  test.setTimeout(240_000);
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, replicateKey: "fake-token", falKey: "fake-token", modelRoles: ROLES } });
  await page.request.post("/api/planner", { data: { action: "reset" } });
  await page.goto("/planner");
  await page.getByLabel(/^brief or script$/i).fill("[plan] A paper boat crosses a rainy city.");
  await rip(page);
  await expect(page.getByText(/^2 shots · \d/).first()).toBeVisible({ timeout: 60_000 });
  await page.getByRole("tab", { name: /^watch$/i }).click();
  await draftOption(page);
  // Phones show the shorter "Let it rip"; wider screens add the output.
  await page.getByRole("button", { name: /^Let it rip( · Draft clips)?$/i }).click();
  const confirm = page.getByRole("dialog", { name: "Confirm generation", exact: true });
  await expect(confirm.locator("[data-render-scope]")).toHaveText("Scope: whole sequence · 2 shots");
  await confirm.getByRole("button", { name: "Let it rip", exact: true }).click();
  await expect.poll(async () => {
    const res = await page.request.get("/api/editor");
    if (!res.ok()) return 0;
    return ((await res.json()) as { shots?: Array<{ assetId?: string | null }> }).shots?.filter(shot => shot.assetId).length ?? 0;
  }, { timeout: 120_000 }).toBe(2);

  await page.reload();
  const strip = page.getByRole("list", { name: "Shot strip", exact: true });
  await expect(strip.getByRole("button")).toHaveCount(2);
  await page.getByRole("tab", { name: "Board", exact: true }).click();
  const board = page.getByRole("list", { name: "Shot board", exact: true });
  const reviewed = new Set<string | null>();
  for (const number of [1, 2]) {
    await closeInspector(page);
    await board.getByRole("button", { name: new RegExp(`^Shot ${number}:`) }).click();
    const review = await openReview(page);
    const length = review.locator("[data-shot-length]");
    await expect(length).toBeVisible();
    reviewed.add(await length.getAttribute("data-shot-length"));
  }
  expect(reviewed.size).toBe(2);
  const href = (await (await openPlanTools(page)).getByRole("menuitem", { name: "Open in Editor", exact: true }).getAttribute("href")) ?? "";
  await page.goto(href);
  await expect(page.locator(".timeline-block")).toHaveCount(2);
  await page.locator(".timeline-block").first().click();
  await openEditorControls(page, "Clip");
  await page.getByLabel("Out", { exact: true }).fill("500");
  await page.getByLabel("Out", { exact: true }).press("Tab");
  await expect(page.locator('[data-save-state="saved"]')).toBeVisible({ timeout: 15_000 });
  await expect.poll(async () => {
    const edit = (await (await page.request.get(`/api/editor?project=${new URL(href, "http://x").searchParams.get("project")}`)).json()) as { shots: Array<{ trimOutMs: number | null }> };
    return edit.shots[0]?.trimOutMs;
  }).toBe(500);

  await page.goto("/planner?view=watch");
  await expect((await openReview(page)).locator("[data-sequence-length]")).toContainText("in the Editor sequence");

  await page.goto(href);
  await exportEditor(page);
  const download = page.getByRole("link", { name: "Download", exact: true });
  await expect(download).toBeVisible({ timeout: 60_000 });
  expect((await page.request.get((await download.getAttribute("href"))!)).ok()).toBe(true);
});
