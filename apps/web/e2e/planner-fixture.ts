import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page } from "./test";
import { closeInspector, generationOptions, openPlanTools } from "./shot";
export const PLANNER_ROLES = { planner: "replicate:deepseek-ai/deepseek-v3.1", image: "replicate:bytedance/seedream-4.5", imageEdit: "replicate:bytedance/seedream-4.5", videoPreview: "fal:alibaba/wan-3.0/reference-to-video", videoFinal: "replicate:kwaivgi/kling-v3-omni-video", qaVision: "replicate:google/gemini-3-flash", describe: "replicate:google/gemini-3-flash", depth: "fal:fal-ai/depth-anything-video", segment: "fal:fal-ai/sam-3/video", stemSplit: "fal:fal-ai/demucs", upscale: "replicate:topazlabs/video-upscale" };
export async function plannerSetup(page: Page) { await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, replicateKey: "fake-token", falKey: "fake-token", modelRoles: PLANNER_ROLES, autoTagNewItems: false, budget: { perJobCalls: 8, perProjectCalls: 80, perJobRetries: 3, perProjectRetries: 24 } } }); await page.request.post("/api/planner", { data: { action: "reset" } }); }
export const plannerState = async (page: Page) => (await (await page.request.get("/api/planner")).json());
export async function addShots(page: Page, count: number) { for (let i = 0; i < count; i++) { await closeInspector(page); const before = (await plannerState(page)).shots.length; await page.getByRole("button", { name: "Add shot", exact: true }).click(); await expect.poll(async () => (await plannerState(page)).shots.length).toBe(before + 1);
  // The board shows the new shot once the add has finished; a click before then is not taken.
  await expect(page.getByRole("button", { name: new RegExp(`^Shot ${before + 1}:`) })).toBeVisible(); } }
export async function seedPlan(page: Page, short = "[plan] A boat crosses a rainy city.") { const response = await page.request.post("/api/planner", { data: { action: "plan", short, groupId: `plan-${Date.now()}` } }); expect(response.ok(), await response.text()).toBe(true); await expect.poll(async () => (await plannerState(page)).shots.length, { timeout: 60_000 }).toBe(short.startsWith("[over]") ? 20 : 2); return plannerState(page); }
export async function draftOption(page: Page) { await closeInspector(page); await generationOptions(page, /^draft clips$/i); }
export async function editBrief(page: Page, text: string) { const menu = await openPlanTools(page); await menu.getByRole("menuitem", { name: "Edit brief", exact: true }).click(); await page.getByLabel("Brief or script", { exact: true }).fill(text); await page.getByRole("dialog", { name: "Edit brief", exact: true }).getByRole("button", { name: "Done", exact: true }).click(); }

/** Three authored shots with pictures through the public API. Rendering is checked in the workflow specs. */
export async function seedPlannerPictures(page: Page, name = "seed") {
  await plannerSetup(page);
  for (const [index, pack] of ["realistic", "realistic-3d", "cel"].entries()) {
    const upload = await page.request.post("/api/uploads", { multipart: { file: { name: `${name}-${pack}.webp`, mimeType: "image/webp", buffer: readFileSync(join(process.cwd(), "apps/web/public/styles", `${pack}.webp`)) } } });
    expect(upload.ok()).toBe(true);
    const { assetId } = await upload.json() as { assetId: string };
    const made = await page.request.post("/api/planner", { data: { action: "add-shot", patch: { prompt: ["A guitarist walks into the light.", "The musician plays a quiet phrase.", "The song ends and the room is still."][index] }, groupId: `structure-${name}` } });
    expect(made.ok()).toBe(true);
    const shot = await made.json() as { id: string };
    const patched = await page.request.post("/api/planner", { data: { action: "patch-shot", shotId: shot.id, patch: { cut: "hard", startFrom: "image", startImageAssetId: assetId } } });
    expect(patched.ok()).toBe(true);
  }
}

