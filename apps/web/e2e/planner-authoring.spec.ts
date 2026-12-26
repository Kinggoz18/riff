import { expect, test } from "./test";
import { addShots, draftOption, plannerSetup } from "./planner-fixture";
import { closeInspector, openInspector, openReview, shotMenu, openPlanTools, openShotSection, pickSelectValue } from "./shot";

const setup = plannerSetup;

test("a three-shot short is authored by hand with shared style and no paid planning", async ({ page }) => {
  const posts: string[] = [];
  page.on("request", request => { if (request.method() === "POST" && new URL(request.url()).pathname === "/api/jobs") posts.push(request.url()); });
  await setup(page);
  await page.request.post("/api/planner", { data: { action: "reset" } });
  await page.goto("/planner?view=board");
  await addShots(page, 3); await closeInspector(page);
  await expect(page.getByRole("list", { name: "Shot board", exact: true }).getByRole("button", { name: /^Shot 3:/ })).toBeVisible();

  await page.getByRole("button", { name: "Project pane", exact: true }).click();
  const pane = page.getByRole("complementary", { name: "Project pane", exact: true }); await pane.getByRole("tab", { name: "Look", exact: true }).click();
  await pickSelectValue(page, /^style pack$/i, "cel"); await page.getByRole("button", { name: "Close project pane", exact: true }).click();
  const planTools = await openPlanTools(page);
  await planTools.getByRole("menuitem", { name: "Apply project cast and look to all", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: /Cast and look applied/ })).toBeVisible();
  await page.getByRole("button", { name: /^Shot 1:/ }).click();
  // Panes start closed: the inspector opens on the selected shot.
  await openInspector(page);
  await page.getByLabel("Shot prompt", { exact: true }).fill("A fox wakes in the snow");
  await openShotSection(page, "Length & join");
  const seconds = page.getByLabel("Seconds", { exact: true });
  if (await seconds.getAttribute("role") === "combobox") await pickSelectValue(page, /^seconds$/i, "6"); else await seconds.fill("6");
  await openShotSection(page, "Look"); await pickSelectValue(page, /^style override$/i, "clay");
  await expect.poll(async () => (await (await page.request.get("/api/planner")).json()).shots[0].stylePresetId).toBe("clay");
  await pickSelectValue(page, /^style override$/i, "");
  await expect(page.getByRole("combobox", { name: /^style override$/i })).toContainText("Same as project");

  await page.goto("/planner?view=board");
  await closeInspector(page);
  await expect(page.getByRole("button", { name: /^Shot 1: A fox wakes in the snow/ })).toBeVisible();
  await page.getByRole("button", { name: /^Shot 3:/ }).click();
  await (await shotMenu(page, 3)).getByRole("menuitem", { name: "Move earlier", exact: true }).click();
  // Seen in its new place first, as a person would: a menu opened while the board still moves closes with it.
  await expect(page.locator(".kit-card[data-selected=true]").getByRole("button", { name: /^Shot 2:/ })).toBeVisible();
  await (await shotMenu(page, 2)).getByRole("menuitem", { name: "Duplicate", exact: true }).click();
  await expect(page.getByRole("list", { name: "Shot board", exact: true }).getByRole("button", { name: /^Shot 4:/ })).toBeVisible();
  // Panes start closed: the copy is selected, and the inspector opens on it.
  await openInspector(page);
  const duplicate = (await (await page.request.get("/api/planner")).json()).shots.find((shot: { title: string }) => shot.title.endsWith("copy"));
  const removeTools = await shotMenu(page, duplicate.index + 1);
  await removeTools.getByRole("menuitem", { name: /^Remove shot/ }).click();
  await removeTools.getByRole("menuitem", { name: /^Press again to remove shot/ }).click();
  await expect(page.getByRole("list", { name: "Shot board", exact: true }).getByRole("button", { name: /^Shot 4:/ })).toHaveCount(0);
  expect(posts).toEqual([]);
});

test("Planner Render opens the same project and shot in Editor without changing takes", async ({ page }) => {
  await setup(page);
  await page.request.post("/api/planner", { data: { action: "reset" } });
  await page.goto("/planner?view=board");
  await addShots(page, 2); await closeInspector(page);
  await page.goto("/planner?view=watch");
  const link = page.getByRole("menuitem", { name: "Open in Editor", exact: true });
  await openPlanTools(page);
  await expect(link).toBeVisible();
  const href = (await link.getAttribute("href")) ?? "";
  expect(href).toMatch(/^\/editor\?project=prj_[0-9A-Z]+&shot=sht_[0-9A-Z]+$/);
  await link.click();
  await expect(page).toHaveURL(/\/editor\?project=prj_/);
  await expect(page.getByRole("button", { name: "Export", exact: true })).toBeVisible();
});

test("a shot can start from a chosen picture and keep it after reload", async ({ page }) => {
  const png = { name: "start.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=", "base64") };
  await setup(page);
  await page.request.post("/api/planner", { data: { action: "reset" } });
  await page.goto("/planner?view=board");
  await addShots(page, 1);
  await openShotSection(page, "Frames");
  await expect(page.getByText("No picture yet. This shot starts from text only.")).toBeVisible();
  const saved = page.waitForResponse(r => r.url().endsWith("/api/planner") && r.request().method() === "POST" && (r.request().postData() ?? "").includes("assetId\":\"ast_"));
  await page.getByLabel("First frame picture").setInputFiles(png);
  await saved;
  const thumb = page.locator("[data-start-picture] img");
  await expect(thumb).toBeVisible();
  await page.goto("/planner?view=board&panel=shot&edit=picture");
  await openInspector(page);
  await expect(page.locator("[data-start-picture] img")).toBeVisible();
  await page.getByRole("button", { name: "Remove picture", exact: true }).click();
  await expect(page.locator("[data-start-picture] img")).toHaveCount(0);
  await expect(page.getByText("No picture yet. This shot starts from text only.")).toBeVisible();
});

test("Render shows authored length and sequence total", async ({ page }) => {
  await setup(page);
  await page.request.post("/api/planner", { data: { action: "reset" } });
  await page.goto("/planner?view=board");
  await addShots(page, 2); await closeInspector(page);
  await page.goto("/planner?view=watch");
  await openReview(page);
  await expect(page.locator("[data-shot-length]")).toHaveCount(1);
  await expect(page.locator("[data-sequence-length]")).toContainText(/^Sequence \d/);
});

test("Render states its scope before any spend", async ({ page }) => {
  await setup(page);
  await page.request.post("/api/planner", { data: { action: "reset" } });
  await page.goto("/planner?view=board");
  await addShots(page, 2); await closeInspector(page);
  const scopeState = await (await page.request.get("/api/planner")).json();
  for (const shot of scopeState.shots) await page.request.post("/api/planner", { data: { action: "patch-shot", shotId: shot.id, patch: { prompt: "A fox walks in the snow." } } });
  await page.goto("/planner?view=watch");
  await draftOption(page); await page.getByRole("button", { name: /^Let it rip/ }).click();
  await expect(page.getByRole("dialog", { name: "Confirm generation" }).locator("[data-render-scope]")).toContainText("2 shots");
});

test("make missing pictures and a continue shot shows continues from", async ({ page }) => {
  test.setTimeout(120_000);
  await setup(page);
  await page.request.put("/api/settings", { data: { modelRoles: { image: "replicate:bytedance/seedream-4.5", imageEdit: "replicate:bytedance/seedream-4.5" } } });
  await page.request.post("/api/planner", { data: { action: "reset" } });
  await page.goto("/planner?view=board");
  await addShots(page, 2); await closeInspector(page);
  const { shots } = await (await page.request.get("/api/planner")).json() as { shots: Array<{ id: string }> };
  for (const [i, shot] of shots.entries()) await page.request.post("/api/planner", { data: { action: "patch-shot", shotId: shot.id, patch: { prompt: `A lantern, shot ${i + 1}` } } });
  await page.reload();
  const posts: string[] = [];
  page.on("request", request => { if (request.method() === "POST" && new URL(request.url()).pathname === "/api/planner") posts.push(request.postData() ?? ""); });
  await expect(page.locator(".plan-dock-summary")).toContainText("1 without a picture");
  await (await openPlanTools(page)).getByRole("menuitem", { name: "Make the missing pictures", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Make missing pictures" });
  await expect(dialog).toBeVisible();
  expect(posts.filter(body => /missing-pictures/.test(body))).toEqual([]);
  await dialog.getByRole("button", { name: "Let it rip", exact: true }).click();
  await expect.poll(async () => ((await (await page.request.get("/api/planner")).json()) as { shots: Array<{ startImageAssetId: string | null }> }).shots[0]?.startImageAssetId ?? null, { timeout: 60_000 }).not.toBeNull();
  await expect(page.locator("[data-missing-pictures]")).toHaveCount(0);
  await page.goto("/planner?view=board&panel=shot&edit=picture");
  await openInspector(page);
  await expect(page.locator("[data-shot-picture=hard] img").first()).toBeVisible();
  await closeInspector(page);
  await page.getByRole("list", { name: "Shot board", exact: true }).getByRole("button", { name: /^Shot 2:/ }).click();
  await openShotSection(page, "Frames");
  await expect(page.locator("[data-shot-picture=continue]")).toContainText("Continues from shot 1");
  await expect(page.locator("[data-shot-picture=continue] img")).toBeVisible();
  await page.getByRole("button", { name: "Make preview", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Let it rip", exact: true }).click();
  await expect(page.getByText("Preview only. The clip starts from the end of shot 1.")).toBeVisible({ timeout: 60_000 });
  const after = await (await page.request.get("/api/planner")).json() as { shots: Array<{ startImageAssetId: string | null; previewAssetId: string | null; cut: string }> };
  expect([after.shots[1]?.cut, after.shots[1]?.startImageAssetId, Boolean(after.shots[1]?.previewAssetId)]).toEqual(["continue", null, true]);
});

test("Delete plan removes the plan and its shots after a confirm", async ({ page }) => {
  await setup(page);
  const retained = await (await page.request.get("/api/planner")).json() as { project: { id: string } };
  const retainedShot = await page.request.post("/api/planner", { data: {
    action: "add-shot", projectId: retained.project.id, patch: { prompt: "Keep this other project." },
  } });
  expect(retainedShot.ok()).toBe(true);
  const keptShot = await retainedShot.json() as { id: string };
  const made = await page.request.post("/api/planner", { data: { action: "create-project" } });
  expect(made.ok()).toBe(true);
  const target = await made.json() as { id: string };
  await page.goto(`/planner?view=board&project=${encodeURIComponent(target.id)}`);
  await addShots(page, 1);
  const before = await (await page.request.get("/api/planner")).json() as {
    project: { id: string }; projects: Array<{ id: string }>; shots: Array<{ id: string }>;
  };
  await closeInspector(page);
  await (await openPlanTools(page)).getByRole("menuitem", { name: "Delete plan", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Delete this plan?" });
  await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect((await (await page.request.get("/api/planner")).json()).shots).toHaveLength(1);
  await closeInspector(page);
  await (await openPlanTools(page)).getByRole("menuitem", { name: "Delete plan", exact: true }).click();
  await dialog.getByRole("button", { name: "Delete plan", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Delete this plan?" })).toHaveCount(0);
  await expect(page.getByRole("alert").filter({ hasText: "could not be loaded" })).toHaveCount(0);
  await expect.poll(async () => {
    const state = await (await page.request.get("/api/planner")).json() as { projects: Array<{ id: string }> };
    return state.projects.map(project => project.id).sort();
  }).toEqual(before.projects.filter(project => project.id !== before.project.id).map(project => project.id).sort());
  const removed = await page.request.get(`/api/planner?project=${encodeURIComponent(before.project.id)}`);
  expect(removed.ok()).toBe(false);
  expect(await removed.json()).toMatchObject({ message: "That project was not found." });
  const remaining = await (await page.request.get("/api/planner")).json() as { shots: Array<{ id: string }> };
  expect(remaining.shots.filter(shot => before.shots.some(deleted => deleted.id === shot.id))).toHaveLength(0);
  const kept = await (await page.request.get(`/api/planner?project=${encodeURIComponent(retained.project.id)}`)).json() as {
    shots: Array<{ id: string; prompt: string }>;
  };
  expect(kept.shots).toContainEqual(expect.objectContaining({ id: keptShot.id, prompt: "Keep this other project." }));
});

test("Stop cancels what is queued or running in the short", async ({ page }) => {
  await setup(page);
  await page.request.post("/api/planner", { data: { action: "reset" } });
  await page.goto("/planner?view=board");
  await addShots(page, 1);
  const cancelled: string[] = [];
  await page.route(/\/api\/planner(\?.*)?$/, async route => {
    if (route.request().method() === "POST") {
      const body = route.request().postData() ?? "";
      if (!body.includes("stop-all")) return route.fallback();
      cancelled.push(body);
      return route.fulfill({ json: { stopped: 1 } });
    }
    const res = await route.fetch();
    const json = await res.json();
    json.jobs = [{ id: "job_fake_running", kind: "video", status: "running", payload: { shotId: json.shots[0].id }, progress: null, result: null, error: null, cancelRequested: false, createdAt: new Date().toISOString(), qa: null }];
    await route.fulfill({ response: res, json });
  });
  await page.reload();
  await closeInspector(page);
  await (await openPlanTools(page)).getByRole("menuitem", { name: "Stop", exact: true }).click();
  await page.getByRole("dialog", { name: "Stop all work?" }).getByRole("button", { name: "Stop", exact: true }).click();
  await expect.poll(() => cancelled.length).toBe(1);
  expect(cancelled[0]).toContain("stop-all");
});

test("stop-all leaves nothing queued or running in the short", async ({ page }) => {
  await setup(page);
  await page.request.post("/api/planner", { data: { action: "reset" } });
  await page.request.post("/api/planner", { data: { action: "add-shot", patch: { prompt: "A fox in the snow" } } });
  const started = await page.request.post("/api/planner", { data: { action: "render", groupId: "group_stop" } });
  expect(started.ok()).toBe(true);
  const stopped = await page.request.post("/api/planner", { data: { action: "stop-all", groupId: "group_stop" } });
  expect(stopped.ok()).toBe(true);
  await expect.poll(async () => ((await (await page.request.get("/api/planner")).json()).jobs as Array<{ status: string }>).filter(job => job.status === "queued" || job.status === "running").length, { timeout: 30_000 }).toBe(0);
});
