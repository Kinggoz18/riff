import { expect, test, type Page } from "./test";
import { closeInspector, openPlanTools, shotDir, snap, rip } from "./shot";

const dir = shotDir("planner-script");

const ROLES = {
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
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=", "base64");

type Planner = {
  shots: Array<{ id: string; prompt: string; durationSec: number; cut: string; startImageAssetId: string | null; references: Array<{ source: { id: string } }> }>;
  jobs: Array<{ kind: string; status: string; payload: { shotId?: string; shotIds?: string[]; prompt?: string; startImageAssetId?: string | null; clips?: Array<{ shotId: string; joinIn?: string }> }; result: { assetId?: string } | null }>;
  project: { world: { defaults?: { references: Array<{ source: { id: string } }> } } };
};

async function setup(page: Page) {
  await page.request.put("/api/settings", {
    data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14, budget: { perJobCalls: 8, perProjectCalls: 80, perJobRetries: 3, perProjectRetries: 24 }, replicateKey: "fake-token", falKey: "fake-token" },
  });
  await page.request.put("/api/settings", { data: { modelRoles: ROLES, autoTagNewItems: false } });
  await page.request.post("/api/planner", { data: { action: "reset" } });
}

const planner = async (page: Page) => (await (await page.request.get("/api/planner")).json()) as Planner;
/** Stitch jobs for exactly these shots; a reset keeps the project, so earlier runs' cuts are still listed. */
const cutsFor = (state: Planner) => state.jobs.filter(job => job.kind === "stitch" && job.payload.shotIds?.join("|") === state.shots.map(shot => shot.id).join("|"));

test("a pasted script with two attached references becomes one joined cut", async ({ page }, info) => {
  test.setTimeout(300_000);
  await setup(page);
  const stamp = Date.now().toString(36);
  const names = [`Ada${stamp}`, `Pier${stamp}`];
  for (const name of names) {
    const up = await (await page.request.post("/api/uploads", { multipart: { file: { name: `${name}.png`, mimeType: "image/png", buffer: PNG } } })).json() as { assetId: string };
    await page.request.post("/api/library/references", { data: { name, kind: "character", notes: "", assetIds: [up.assetId] } });
  }
  const posts: string[] = [];
  page.on("request", request => { if (request.method() === "POST" && new URL(request.url()).pathname === "/api/planner") posts.push(String((request.postDataJSON() as { action?: string }).action)); });

  await page.goto("/planner");
  // The pane starts open on a wide screen and closed on a narrow one: open it only when it is closed.
  const pane = page.getByRole("complementary", { name: "Project pane", exact: true });
  if (!(await pane.isVisible())) await page.getByRole("button", { name: "Project pane", exact: true }).click();
  await pane.getByRole("tab", { name: "Assets", exact: true }).click();
  for (const name of names) { await pane.getByRole("button", { name: `+ Add ${name} to cast`, exact: true }).click(); await expect(pane.getByRole("button", { name: `+ Add ${name} to cast`, exact: true })).toHaveCount(0); }
  await page.getByRole("button", { name: "Close project pane", exact: true }).click();
  const script = [
    "Scene 1 (0:00–0:04)",
    `${names[0]} walks to the end of a wooden pier at dusk.`,
    "CAMERA: slow push in.",
    "END: She stops at the edge.",
    "Scene 2 (0:04–0:08)",
    "She looks down at the dark water.",
    "Scene 3 (0:08–0:12)",
    "Hard cut to Image 2, empty, lamps coming on.",
  ].join("\n");
  await page.getByLabel("Brief or script", { exact: true }).fill(script);
  await rip(page);
  await expect.poll(async () => (await planner(page)).shots.length, { timeout: 60_000 }).toBe(3);

  let state = await planner(page);
  const [ada, pier] = state.project.world.defaults!.references.map(use => use.source.id);
  expect(state.shots.map(shot => [shot.prompt.replace(/\nPeople in frame are limited to .*$/s, ""), shot.durationSec, shot.cut])).toEqual([
    [`${names[0]} walks to the end of a wooden pier at dusk.\nCAMERA: slow push in. Ends with: She stops at the edge.`, 4, "hard"],
    ["She looks down at the dark water.", 4, "continue"],
    ["Hard cut to Image 2, empty, lamps coming on.", 4, "hard"],
  ]);
  expect(state.shots.map(shot => shot.references.map(use => use.source.id))).toEqual([[ada], [ada, pier], [pier]]);

  await page.getByRole("tab", { name: /^board$/i }).click();
  await expect(page.locator(".plan-dock-summary")).toContainText("2 without a picture");
  await (await openPlanTools(page)).getByRole("menuitem", { name: "Make the missing pictures", exact: true }).click();
  await page.getByRole("dialog", { name: "Make missing pictures" }).getByRole("button", { name: "Let it rip", exact: true }).click();
  await expect.poll(async () => (await planner(page)).shots.filter(shot => shot.startImageAssetId).length, { timeout: 90_000 }).toBe(2);

  await closeInspector(page);
  await expect(page.locator(".plan-dock-summary")).toHaveText("3 shots · 0:12");
  await page.getByRole("tab", { name: /^watch$/i }).click();
  await rip(page);
  await expect.poll(async () => { const state = await planner(page); return state.jobs.filter(job => job.kind === "video" && job.status === "succeeded" && state.shots.some(shot => shot.id === job.payload.shotId)).length; }, { timeout: 120_000 }).toBe(3);
  await expect(page.locator(".plan-dock-primary")).toContainText("Join the cut", { timeout: 60_000 });
  expect(cutsFor(await planner(page))).toHaveLength(0);
  await rip(page);
  await expect.poll(async () => cutsFor(await planner(page))[0]?.status ?? "none", { timeout: 120_000 }).toBe("succeeded");
  const review = page.locator(".kit-inspector"); await expect(review).toBeVisible(); await expect(review.locator("header")).toContainText("Cut");
  const countBeforeApproval = (await planner(page)).jobs.length;
  await review.getByRole("button", { name: "Use this take", exact: true }).click();
  await expect.poll(async () => (cutsFor(await planner(page))[0] as { approved?: boolean })?.approved).toBe(true);
  expect((await planner(page)).jobs).toHaveLength(countBeforeApproval);
  await closeInspector(page);
  await expect(page.getByRole("button", { name: /^Let it rip/ })).toContainText("Make it HD");
  await expect(page.getByRole("button", { name: /^Let it rip/ })).toBeEnabled();

  state = await planner(page);
  const video = (shotId: string) => state.jobs.find(job => job.kind === "video" && job.payload.shotId === shotId)!;
  expect(video(state.shots[0]!.id).payload.startImageAssetId).toBe(state.shots[0]!.startImageAssetId);
  expect(video(state.shots[2]!.id).payload.startImageAssetId).toBe(state.shots[2]!.startImageAssetId);
  expect(video(state.shots[1]!.id).payload.prompt).toMatch(/^Continues directly from the previous shot: She stops at the edge\. Keep the camera moving: slow push in\. /);
  const stitchJobs = cutsFor(state);
  expect(stitchJobs).toHaveLength(1);
  expect(stitchJobs[0]!.payload.clips?.map(clip => clip.joinIn ?? null)).toEqual([null, "continue", null]);
  expect(stitchJobs[0]!.result?.assetId).toBeTruthy();
  // Every paid step went through Let it rip; nothing else spent.
  expect(posts.filter(action => ["plan", "missing-pictures", "make-picture", "make-preview", "render", "hd"].includes(action))).toEqual(["plan", "missing-pictures", "render"]);
  expect(posts.filter(action => action === "stitch")).toEqual(["stitch"]);
  await snap(page, dir, info, "planner-script-cut");
});
