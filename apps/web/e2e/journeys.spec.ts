import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import Database from "better-sqlite3";
import { draftOption, PLANNER_ROLES } from "./planner-fixture";
import { closeCreateInspector, closeInspector, confirmCreate, createReview, createSection, createTakeMenu, exportEditor, openPlanTools, openShotSection, pickSelect, rip } from "./shot";
import { expect, test, type Page } from "./test";

const picture = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
test.use({ actionTimeout: 12_000 });

/** The Planner's button while its next step is this one. A phone's button reads Let it rip alone, with the step in the page unseen. */
const nextStep = (page: Page, step: string) => page.locator(".plan-dock-primary").filter({ hasText: `Let it rip · ${step}` });

const projectLook = { stylePackId: "cel" };

type Take = {
  id: string;
  kind: string;
  status: string;
  payload: { projectId?: string; shotId?: string; prompt?: string };
  result?: { assetId?: string; providerJobId?: string; referenceSnapshot?: { references: Array<{ character?: string }> } };
};

function fixtureDir(): string {
  const dir = process.env.RIFF_DATA_DIR;
  if (!dir || !basename(dir).startsWith("riff-e2e-run-")) throw new Error("A disposable browser fixture is required.");
  return dir;
}

async function freshProject(page: Page) {
  await page.request.put("/api/settings", { data: {
    onboarded: true, storage: { kind: "local", localDir: "files" }, replicateKey: "fake-token", falKey: "fake-token",
    modelRoles: PLANNER_ROLES, autoTagNewItems: false, routingMode: "settings",
    qa: { autoReshoot: false, floor: 70, checkEveryDraft: true }, recast: { autoRetry: false },
    budget: { perJobCalls: 8, perProjectCalls: 80, perJobRetries: 3, perProjectRetries: 24 },
  } });
  const created = await page.request.post("/api/planner", { data: { action: "create-project" } });
  expect(created.ok(), await created.text()).toBe(true);
  return (await created.json() as { id: string }).id;
}

async function plannerAction(page: Page, projectId: string, action: string, fields = {}) {
  const res = await page.request.post("/api/planner", { data: { projectId, action, ...fields } });
  expect(res.ok(), await res.text()).toBe(true);
  return await res.json();
}

async function state(page: Page, projectId: string) {
  const res = await page.request.get(`/api/planner?project=${projectId}`, { maxRetries: 2 });
  expect(res.ok()).toBe(true);
  return await res.json() as { project: { id: string }; shots: Array<{ id: string; startImageAssetId?: string; stylePresetId?: string }>; jobs: Take[] };
}

async function job(page: Page, id: string): Promise<Take> {
  const response = await page.request.get(`/api/jobs/${id}`);
  expect(response.ok()).toBe(true);
  return await response.json() as Take;
}

async function settled(page: Page, id: string) {
  await expect.poll(async () => (await job(page, id)).status, { timeout: 80_000 }).toBe("succeeded");
  return await job(page, id);
}

async function startedFromCreate(page: Page, prompt: string) {
  await closeCreateInspector(page);
  await page.getByLabel("Prompt", { exact: true }).fill(prompt);
  const submission = page.waitForResponse(response => new URL(response.url()).pathname === "/api/jobs" && response.request().method() === "POST");
  await page.getByRole("button", { name: "Let it rip", exact: true }).click();
  const response = await submission;
  expect(response.ok(), await response.text()).toBe(true);
  return await settled(page, (await response.json() as { id: string }).id);
}

function wire(take: Take): Record<string, unknown> {
  expect(take.result?.providerJobId).toBeTruthy();
  const stored = JSON.parse(readFileSync(join(fixtureDir(), "fake-jobs-fal.json"), "utf8")) as {
    jobs: Record<string, { request?: { input: Record<string, unknown> } }>;
  };
  const request = stored.jobs[take.result!.providerJobId!]?.request;
  expect(request, "the fake provider recorded the submitted request").toBeDefined();
  return request!.input;
}

async function nextDraft(page: Page, projectId: string, shotId: string) {
  const original = new Set((await state(page, projectId)).jobs.map(row => row.id));
  await draftOption(page);
  await expect(nextStep(page, "Draft clips")).toBeEnabled({ timeout: 90_000 });
  await rip(page);
  const find = async () => (await state(page, projectId)).jobs.find(row => row.kind === "video" && row.payload.shotId === shotId && !original.has(row.id));
  await expect.poll(async () => (await find())?.status, { timeout: 90_000 }).toBe("succeeded");
  return (await find())!;
}

test("Home clip becomes an HD take and an Editor download", async ({ page }) => {
  test.setTimeout(180_000);
  const projectId = await freshProject(page);
  await page.goto("/");
  const submission = page.waitForResponse(response => new URL(response.url()).pathname === "/api/jobs" && response.request().method() === "POST");
  await page.getByLabel("Describe what you want to make").fill("A paper boat crosses a quiet pool at dawn.");
  await page.getByRole("button", { name: "Let it rip", exact: true }).click();
  const response = await submission;
  expect(response.ok(), await response.text()).toBe(true);
  const { id } = await response.json() as { id: string };
  expect((await settled(page, id)).payload.projectId).toBe(projectId);
  await expect(page.locator(`[data-take='${id}'] button[aria-pressed=true]`)).toBeVisible();
  const review = await createReview(page);
  // Every draft is checked after it is made; it can be used once that check is done.
  await expect(review.getByRole("button", { name: "Use this take", exact: true })).toBeVisible({ timeout: 60_000 });
  await review.getByRole("button", { name: "Use this take", exact: true }).click();
  await review.getByRole("button", { name: "Make it HD", exact: true }).click();
  await confirmCreate(page);
  await expect(page.getByRole("button", { name: /, Ready$/ })).toHaveCount(2, { timeout: 90_000 });
  const menu = await createTakeMenu(page);
  await menu.getByRole("button", { name: "Add to edit", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/editor\\?project=${projectId}`));
  await expect(page.locator(".timeline-block")).toHaveCount(1);
  await exportEditor(page);
  const link = page.getByRole("link", { name: "Download", exact: true });
  await expect(link).toBeVisible({ timeout: 60_000 });
  const download = await page.request.get((await link.getAttribute("href"))!);
  expect(download.ok()).toBe(true);
  expect(download.headers()["content-type"]).toContain("video/");
});

test("Home script becomes pictures, draft playback and a joined cut", async ({ page }) => {
  test.setTimeout(240_000);
  const projectId = await freshProject(page);
  await page.goto("/");
  const script = "SCENE 1. A boat leaves the harbour at dawn.\nSCENE 2. The boat meets a storm.";
  await page.getByLabel("Describe what you want to make").fill(script);
  await page.getByRole("button", { name: /^Plan it instead/ }).click();
  await expect(page.getByLabel("Brief or script", { exact: true })).toHaveValue(script);
  await rip(page);
  await expect.poll(async () => (await state(page, projectId)).shots.length, { timeout: 60_000 }).toBe(2);
  await page.getByRole("tab", { name: "Board", exact: true }).click();
  await expect(page.getByRole("list", { name: "Shot board" }).getByRole("button", { name: /^Shot \d+:/ })).toHaveCount(2);
  await expect(nextStep(page, "Make pictures")).toBeVisible();
  await rip(page);
  await expect.poll(async () => (await state(page, projectId)).shots.some(shot => shot.startImageAssetId), { timeout: 90_000 }).toBe(true);
  await closeInspector(page);
  await page.getByRole("tab", { name: "Watch", exact: true }).click();
  await expect(nextStep(page, "Draft clips")).toBeEnabled();
  await rip(page);
  await expect(page.getByRole("tab", { name: "Clips", exact: true })).toBeEnabled({ timeout: 100_000 });
  await closeInspector(page);
  await page.getByRole("tab", { name: "Clips", exact: true }).click();
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(page.locator("[data-watch-time]")).not.toContainText("0:00 /");
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(nextStep(page, "Join the cut")).toBeEnabled({ timeout: 90_000 });
  await rip(page);
  await expect.poll(async () => (await state(page, projectId)).jobs.find(row => row.kind === "stitch")?.status, { timeout: 90_000 }).toBe("succeeded");
  const cutReview = page.getByRole("complementary", { name: "Inspector", exact: true });
  await expect(cutReview.getByRole("tab", { name: "Review", exact: true })).toHaveAttribute("aria-selected", "true", { timeout: 45_000 });
  await cutReview.getByRole("button", { name: "Close inspector", exact: true }).click();
  await page.getByRole("tab", { name: "Full film", exact: true }).click();
  await expect(page.locator("video[aria-label='Joined cut']")).toBeVisible();
  await (await openPlanTools(page)).getByRole("menuitem", { name: "Open in Editor", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/editor\\?project=${projectId}`));
  await expect(page.locator(".timeline-block")).toHaveCount(2);
});

test("one uploaded cast picture reaches Create and Planner and saved takes stay frozen", async ({ page }) => {
  test.setTimeout(240_000);
  const projectId = await freshProject(page);
  await page.goto("/library?filter=references");
  await page.getByRole("button", { name: "Upload", exact: true }).click();
  await page.getByLabel("Name", { exact: true }).fill("Maya");
  await page.getByLabel("Reference images").setInputFiles({ name: "maya.png", mimeType: "image/png", buffer: picture });
  const save = page.getByRole("button", { name: "Save", exact: true });
  await expect(save).toBeEnabled({ timeout: 60_000 });
  await save.click();
  const inspector = page.getByRole("complementary", { name: "Inspector", exact: true });
  await inspector.getByRole("button", { name: "Add to cast", exact: true }).click();
  await expect(inspector.getByRole("button", { name: "In cast", exact: true })).toBeDisabled();

  await page.goto("/generate");
  await closeCreateInspector(page);
  await page.getByRole("button", { name: "Project pane", exact: true }).click();
  const pane = page.getByRole("complementary", { name: "Project pane", exact: true });
  await pane.getByRole("tab", { name: "Cast", exact: true }).click();
  const description = pane.getByLabel("Description of Maya", { exact: true });
  await expect(description).toBeVisible();
  await description.fill("A purple scarf");
  await description.press("Tab");
  await expect.poll(async () => (await (await page.request.get(`/api/projects/${projectId}/memory`)).json()).memory.cast[0]?.description).toBe("A purple scarf");
  await pane.getByRole("button", { name: "Close project pane", exact: true }).click();
  const first = await startedFromCreate(page, "@Maya waves from the pier.");
  const sent = wire(first);
  expect(sent.reference_image_urls).toEqual([expect.stringContaining("https://files.example/fake/assets/")]);
  expect(sent.prompt).toContain("A purple scarf");
  await createReview(page);
  await inspector.getByRole("tab", { name: "Sent", exact: true }).click();
  await expect(inspector.getByRole("list", { name: "Pictures sent" })).toContainText("Maya");
  await closeCreateInspector(page);
  await page.getByRole("button", { name: "Project pane", exact: true }).click();
  await description.fill("A yellow raincoat");
  await description.press("Tab");
  await expect.poll(async () => (await (await page.request.get(`/api/projects/${projectId}/memory`)).json()).memory.cast[0]?.description).toBe("A yellow raincoat");
  await pane.getByRole("button", { name: "Close project pane", exact: true }).click();

  const { id: shotId } = await plannerAction(page, projectId, "add-shot", { patch: { prompt: "Maya waits for the ferry." } });
  await page.goto("/planner?view=board");
  const next = wire(await nextDraft(page, projectId, shotId));
  expect(next.reference_image_urls).toEqual(sent.reference_image_urls);
  expect(next.prompt).toContain("A yellow raincoat");
  expect(wire(await job(page, first.id))).toEqual(sent);
});

test("one Look reaches Create and Planner while a shot can override the pack", async ({ page }) => {
  test.setTimeout(240_000);
  const projectId = await freshProject(page);
  await page.goto("/generate");
  await closeCreateInspector(page);
  await page.getByRole("button", { name: "Project pane", exact: true }).click();
  const pane = page.getByRole("complementary", { name: "Project pane", exact: true });
  await pane.getByRole("tab", { name: "Look", exact: true }).click();
  await pickSelect(page, /^style pack$/i, /^cel$/i);
  const readLook = async () => (await (await page.request.get(`/api/projects/${projectId}/memory`)).json()).memory.look;
  await expect.poll(readLook).toMatchObject(projectLook);
  // A drawn pack is the whole look: Photoreal is not offered beside it, and its words never reach the model.
  await expect(pane.getByText("This style draws its own look, so lens looks and Photoreal do not apply.", { exact: true })).toBeVisible();
  await expect(pane.getByRole("checkbox", { name: "Photoreal", exact: true })).toHaveCount(0);
  await pane.getByRole("button", { name: "Close project pane", exact: true }).click();
  const look = await createSection(page, "Look");
  await expect(look).toContainText("Cel");
  const create = wire(await startedFromCreate(page, "A cyclist waits under a bridge."));
  expect(create.prompt).toContain("clean ink lines, flat color, cel look");
  expect(create.prompt).not.toContain("natural skin texture");

  const { id: shotId } = await plannerAction(page, projectId, "add-shot", { patch: { prompt: "A cyclist rides over the bridge." } });
  await page.goto("/planner?view=board");
  const inherited = wire(await nextDraft(page, projectId, shotId));
  expect(inherited.prompt).toContain("clean ink lines, flat color, cel look");
  expect(inherited.prompt).not.toContain("natural skin texture");
  await closeInspector(page);
  await page.getByRole("button", { name: /^Shot 1:/ }).click();
  await openShotSection(page, "Look");
  await pickSelect(page, /^style override$/i, /^realistic$/i);
  await expect.poll(async () => (await state(page, projectId)).shots[0]?.stylePresetId).toBe("realistic");
  expect(await readLook()).toMatchObject(projectLook);
});

test("a saved legacy reference appears in Cast and still reaches the provider", async ({ page }) => {
  test.setTimeout(150_000);
  const projectId = await freshProject(page);
  const upload = await page.request.post("/api/uploads", { multipart: { file: { name: "legacy.png", mimeType: "image/png", buffer: picture } } });
  expect(upload.ok(), await upload.text()).toBe(true);
  const { assetId } = await upload.json() as { assetId: string };
  const { id: shotId } = await plannerAction(page, projectId, "add-shot", { patch: { prompt: "Inez walks past the station." } });
  const db = new Database(join(fixtureDir(), "riff.db"));
  try {
    db.prepare("UPDATE projects SET world_json = ? WHERE id = ?").run(JSON.stringify({
      logline: "", story: "", format: null, scene: null, shots: [],
      defaults: { references: [{ source: { type: "asset", id: assetId }, role: "identity", strength: .5, character: "Inez" }], stylePresetId: null },
    }), projectId);
  } finally { db.close(); }
  await page.goto("/planner?view=board");
  await page.getByRole("button", { name: "Project pane", exact: true }).click();
  const pane = page.getByRole("complementary", { name: "Project pane", exact: true });
  await expect(pane.getByLabel("Description of Inez", { exact: true })).toBeVisible();
  await pane.getByRole("button", { name: "Close project pane", exact: true }).click();
  const sent = wire(await nextDraft(page, projectId, shotId));
  expect(sent.reference_image_urls).toEqual([`https://files.example/fake/assets/${assetId}`]);
});

test("supported pane toggles and bracket shortcuts survive reloads", async ({ page }) => {
  test.setTimeout(90_000);
  // On a narrow screen a pane is a sheet: a reload always closes it, open or not.
  const stays = (page.viewportSize()?.width ?? 1440) >= 900;
  await freshProject(page);
  for (const [route, panes] of [
    ["/generate", ["project", "inspector"]],
    ["/planner", ["project", "inspector"]],
    ["/editor", ["project", "inspector"]],
    ["/library", ["inspector"]],
    ["/usage", ["inspector"]],
    // Recast keeps its settings and review in the inspector and has no project pane (Recast v3).
    ["/recast", ["inspector"]],
  ] as const) {
    await page.goto(route);
    for (const pane of panes) {
      const toggle = page.locator(`[data-pane-toggle='${pane}']`);
      const panel = page.locator(`[data-pane='${pane}']`);
      const keyboardOnly = route === "/library" || route === "/usage";
      if (keyboardOnly) {
        await expect(toggle).toHaveCount(0);
        await page.keyboard.press(pane === "project" ? "[" : "]");
      } else {
        await expect(toggle).toHaveAttribute("aria-pressed", "false");
        await toggle.click();
      }
      await expect(panel).toBeVisible();
      await page.reload();
      if (stays) {
        await expect(panel).toBeVisible();
        await page.keyboard.press(pane === "project" ? "[" : "]");
      }
      await expect(panel).toHaveCount(0);
      await page.keyboard.press(pane === "project" ? "[" : "]");
      await expect(panel).toBeVisible();
      await panel.getByRole("button", { name: pane === "project" ? "Close project pane" : "Close inspector", exact: true }).click();
      await page.reload();
      await expect(panel).toHaveCount(0);
      if (!keyboardOnly) await expect(toggle).toHaveAttribute("aria-pressed", "false");
    }
  }
});
