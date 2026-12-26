import { expect, test } from "./test";
import { addShots, editBrief, plannerSetup, plannerState, seedPlannerPictures } from "./planner-fixture";
import { closeInspector, generationOptions, openInspector, openPlanTools, openShotSection, pickSelect, pickSelectValue, rip, shotDir, snap } from "./shot";
const dir = shotDir("planner-board");
test.setTimeout(120_000);

test("Planner has Script, Board and Watch, and old step links redirect", async ({ page }) => {
  await plannerSetup(page);
  for (const [old, now] of [["idea", /\/planner$/], ["shots", /view=board$/], ["storyboard", /view=watch/], ["render", /view=board&render=1/]] as const) {
    await page.goto(`/planner?step=${old}`); await expect(page).toHaveURL(now); await expect(page).not.toHaveURL(/step=/);
  }
  await page.goto("/planner"); const views = page.getByRole("tablist", { name: "Planner views", exact: true });
  await expect(views.getByRole("tab", { name: "Script" })).toHaveAttribute("aria-selected", "true");
  await views.getByRole("tab", { name: "Board" }).click(); await expect(page.getByRole("tablist", { name: "Board view" })).toHaveCount(0);
  await views.getByRole("tab", { name: "Watch" }).click(); await expect(page).toHaveURL(/view=watch/);
});
test("Planner can skip an empty brief and confirms before clearing authored shots", async ({ page }, info) => {
  await plannerSetup(page);
  await page.goto("/planner");
  await page.getByRole("button", { name: "Skip, add shots myself", exact: true }).click();
  await expect(page.getByText("No shots yet.", { exact: true })).toBeVisible();
  expect((await plannerState(page)).shots).toHaveLength(0);

  const added = await page.request.post("/api/planner", { data: { action: "add-shot", patch: { prompt: "A boat crosses the bay." } } });
  expect(added.ok()).toBe(true);
  const { project } = await plannerState(page);
  const memoryUrl = `/api/projects/${project.id}/memory`;
  const { memory } = await (await page.request.get(memoryUrl)).json();
  const saved = await page.request.put(memoryUrl, { data: { revision: memory.revision, look: { ...memory.look, notes: "Keep the warm light." } } });
  expect(saved.ok()).toBe(true);
  await page.request.post("/api/planner", { data: { action: "set-plan-options", projectId: project.id, format: null, genre: null } });
  await page.goto("/planner");
  // The brief opens beside the plan; opening and closing it removes nothing.
  await page.locator(".plan-brief-bar").click();
  const editor = page.getByRole("dialog", { name: "Brief", exact: true });
  await expect(editor.getByLabel("Brief or script", { exact: true })).toBeVisible();
  await snap(page, dir, info, "edit-brief");
  await editor.getByRole("button", { name: "Close", exact: true }).click();
  expect((await plannerState(page)).shots).toHaveLength(1);
  // A different brief on a planned project asks first; a new project carries the cast, look and sound.
  const short = "[plan] A kite drifts over the harbour.";
  const asked = await page.request.post("/api/planner", { data: { action: "plan", projectId: project.id, short, groupId: "brief-choice" } });
  expect(asked.status()).toBe(409);
  expect((await asked.json()).message).toBe("This project already has a plan.");
  const forked = await page.request.post("/api/planner", { data: { action: "plan", projectId: project.id, short, groupId: "brief-choice", briefChoice: "new" } });
  expect(forked.ok(), await forked.text()).toBe(true);
  const { payload } = await forked.json() as { payload: { projectId: string } };
  expect(payload.projectId).not.toBe(project.id);
  expect((await (await page.request.get(`/api/projects/${payload.projectId}/memory`)).json()).memory.look.notes).toBe("Keep the warm light.");
  expect((await (await page.request.get(memoryUrl)).json()).memory.look.notes).toBe("Keep the warm light.");
});
test("cards show only the picture, number, length, a status dot and a join mark; the inspector edits the rest", async ({ page }, info) => {
  await plannerSetup(page); await page.goto("/planner?view=board"); await addShots(page, 2); await closeInspector(page);
  const board = page.getByRole("list", { name: "Shot board", exact: true }); await expect(board.getByRole("listitem")).toHaveCount(3);
  await expect(board.locator("input,select,textarea,[role=combobox]")).toHaveCount(0); await expect(board.getByRole("listitem").first()).toContainText("No picture yet"); await expect(board.getByRole("listitem").first()).not.toContainText("Ready"); await expect(board.getByRole("listitem").first()).toContainText(/0:04/);
  await snap(page, dir, info, "board"); await board.getByRole("button", { name: /^Shot 1:/ }).click(); await openShotSection(page, "Camera");
  await pickSelectValue(page, /^shot type$/i, "close-up"); await expect.poll(async () => (await plannerState(page)).shots[0]?.framing).toBe("close-up");
  await page.getByLabel("Lens", { exact: true }).fill("35mm"); await page.getByLabel("Viewpoint", { exact: true }).fill("eye level"); await page.getByLabel("Viewpoint", { exact: true }).blur();
  await expect.poll(async () => (await plannerState(page)).shots[0]?.spec?.camera?.lens).toBe("35mm");
});
test("script scenes and shots link both ways, and a changed scene says so", async ({ page }, info) => {
  await plannerSetup(page); await page.goto("/planner"); const script = "SCENE 1. A paper boat leaves the harbour at dawn. [plan]\nSCENE 2. The boat meets a storm on open water.";
  await page.getByLabel("Brief or script", { exact: true }).fill(script); await rip(page); await expect.poll(async () => (await plannerState(page)).shots.length, { timeout: 60_000 }).toBe(2);
  await page.goto("/planner"); const document = page.getByRole("article", { name: "Script document" }); await document.getByRole("button", { name: /^Scene 2\s*:/i }).click();
  await openInspector(page); await expect(page.locator(".kit-inspector > header")).toContainText("Shot 02"); await closeInspector(page); await expect(page.locator(".plan-script-document [data-selected=true]")).toContainText("Scene 2");
  await editBrief(page, script.replace("a storm", "a calm")); await expect(page.locator("[data-script-changed]")).toContainText("Scene 2 changed"); await snap(page, dir, info, "script-link");
  await page.locator("[data-script-changed]").getByRole("button", { name: /review/i }).click(); await expect(page.getByRole("dialog", { name: "Review script changes" })).toContainText("a calm");
});
test("several shots can be picked and changed together, and nothing is generated", async ({ page }, info) => {
  await plannerSetup(page); await page.goto("/planner?view=board"); await addShots(page, 3); await closeInspector(page);
  const posts: string[] = []; page.on("request", request => { if (request.method() === "POST" && /\/api\/jobs$/.test(request.url())) posts.push(request.url()); });
  const board = page.getByRole("list", { name: "Shot board", exact: true }); await board.getByRole("button", { name: /^Shot 1:/ }).click(); await closeInspector(page);
  await board.getByRole("button", { name: /^Shot 2:/ }).click({ modifiers: ["Shift"] }); const batch = page.locator("[data-batch-panel]"); await expect(batch).toContainText("2 shots selected");
  await pickSelect(page, /^batch shot type$/i, /^close-up$/i); await pickSelect(page, /^batch seconds$/i, /^6 seconds$/i); await snap(page, dir, info, "batch"); await batch.getByRole("button", { name: /apply to 2 shots/i }).click();
  await expect.poll(async () => (await plannerState(page)).shots.map((s: { framing: string; durationSec: number }) => [s.framing, s.durationSec])).toEqual([["close-up", 6], ["close-up", 6], ["", expect.any(Number)]]); expect(posts).toEqual([]);
  await batch.getByRole("button", { name: /clear selection/i }).click(); await expect(batch).toHaveCount(0);
});
test("Watch plays with shot boundaries and join dots; cast moves to Board", async ({ page }, info) => {
  await plannerSetup(page); await page.goto("/planner?view=board"); await addShots(page, 3); await closeInspector(page);
  const cast = page.getByRole("button", { name: "Show cast", exact: true });
  if (await cast.isVisible()) await cast.click(); else { const menu = await openPlanTools(page); await menu.getByRole("menuitemcheckbox", { name: "Show cast", exact: true }).click(); }
  await expect(page.locator(".plan-picture-cast")).toHaveCount(3);
  await page.getByRole("tab", { name: "Watch", exact: true }).click();
  const clippedTabs = await page.getByRole("tablist", { name: "Planner views" }).evaluate(tabs => {
    const region = tabs.parentElement!.getBoundingClientRect();
    return Array.from(tabs.querySelectorAll("button")).flatMap(tab => {
      const bounds = tab.getBoundingClientRect();
      return bounds.left < region.left - 1 || bounds.right > region.right + 1 ? [tab.textContent] : [];
    });
  });
  expect(clippedTabs).toEqual([]);
  const watch = page.locator("[data-watch]"); await expect(watch.getByRole("list", { name: "Shot boundaries" }).getByRole("button")).toHaveCount(2); await expect(watch.getByRole("list", { name: "Cast by shot" })).toHaveCount(0);
  const time = watch.locator("[data-watch-time]"); await watch.getByRole("button", { name: "Play", exact: true }).click(); await expect(time).not.toContainText("0:00 /", { timeout: 5000 }); await watch.getByRole("button", { name: "Pause", exact: true }).click(); await watch.getByRole("slider", { name: "Playhead" }).fill("5"); await expect(time).toContainText("Shot 02"); await snap(page, dir, info, "watch");
  await watch.getByRole("list", { name: "Shot boundaries" }).getByRole("button").first().click(); await openInspector(page); await expect(page.locator(".kit-inspector").getByRole("tab", { name: "Review", exact: true })).toHaveAttribute("aria-selected", "true");
});
test("Frames offers an end picture, another angle and two models, and each picture asks before it spends", async ({ page }, info) => {
  await plannerSetup(page); await page.goto("/planner?view=board"); await addShots(page, 2); await closeInspector(page); await page.getByRole("button", { name: /^Shot 1:/ }).click(); await openInspector(page); await page.getByLabel("Shot prompt", { exact: true }).fill("A lighthouse at dusk"); await openShotSection(page, "More pictures");
  const extras = page.locator("[data-frames-extras]"); await expect(extras.getByRole("region", { name: "Ends on" })).toBeVisible(); // What cannot be used yet is left out, or says in one line what it waits for.
  await expect(extras.getByRole("button", { name: /use shot 2's picture/i })).toHaveCount(0); await expect(extras.getByRole("button", { name: "Make an end picture", exact: true })).toBeDisabled(); await expect(extras.locator("[data-end-picture-line]")).toHaveText("Make the shot's picture first."); await expect(extras.getByRole("region", { name: "Another angle" })).toBeVisible(); await snap(page, dir, info, "frames");
  const count = async () => (await plannerState(page)).jobs.filter((j: { kind: string; payload: { shotPicture?: string } }) => j.kind === "image" && j.payload.shotPicture === "first").length;
  const before = await count(); await extras.getByRole("button", { name: /^try 2 models$/i }).click(); const dialog = page.getByRole("dialog", { name: /try 2 models/i }); await expect(dialog.locator("[data-price-line]").first()).toBeVisible(); expect(await count()).toBe(before); await dialog.getByRole("button", { name: "Let it rip", exact: true }).click(); await expect.poll(count, { timeout: 30_000 }).toBe(before + 2);
});

test("a shot that carries on from the one before can have an end picture, and the button says what it waits for when it cannot", async ({ page }, info) => {
  await seedPlannerPictures(page, "ends"); const { shots } = await plannerState(page) as { shots: Array<{ id: string }> };
  const patch = async (at: number, change: Record<string, unknown>) => { const got = await page.request.post("/api/planner", { data: { action: "patch-shot", shotId: shots[at]!.id, patch: change } }); expect(got.ok()).toBe(true); };
  await patch(0, { cameraPresetId: "static" }); await patch(1, { cut: "continue", cameraPresetId: "static", prompt: "The musician plays a quiet phrase. Ends with: The musician lowers the guitar." });
  const open = async (at: number) => { await page.goto("/planner?view=board"); await closeInspector(page); await page.getByRole("button", { name: new RegExp(`^Shot ${at + 1}:`) }).click(); await openInspector(page); await openShotSection(page, "More pictures"); return page.locator("[data-frames-extras]"); };
  let extras = await open(1);
  const make = () => extras.getByRole("button", { name: "Make an end picture", exact: true }); const line = () => extras.locator("[data-end-picture-line]");
  await expect(make()).toBeEnabled(); await line().scrollIntoViewIfNeeded(); await snap(page, dir, info, "end-picture-continue");
  await make().click(); const dialog = page.getByRole("dialog", { name: "Make an end picture" }); await expect(dialog.locator("[data-price-line]").first()).toBeVisible();
  await dialog.getByRole("button", { name: "Let it rip", exact: true }).click();
  await expect(extras.getByRole("img", { name: "End picture" })).toBeVisible({ timeout: 30_000 }); await expect(extras.getByRole("button", { name: "Clear end picture" })).toBeVisible();
  // On a model picked on the shots that takes frames only, someone who comes in partway makes the end picture due by itself,
  // whatever the default model takes, and the shot stays on that model.
  const kling = { provider: "replicate", id: "kwaivgi/kling-v4.5-preview" };
  for (const at of [0, 1, 2]) await patch(at, { spec: { ...(await plannerState(page)).shots[at].spec, model: kling, ...(at === 1 ? { subjects: [{ label: "The musician", action: "", enters: true }] } : {}) }, ...(at === 1 ? { endImageAssetId: null } : {}) });
  const ready = await plannerState(page); expect(ready.sound.endPicturesDue).toContain(shots[1]!.id); expect(ready.shots.map((row: { spec: { route: { model: string } } }) => row.spec.route.model)).toEqual(shots.map(() => `${kling.provider}:${kling.id}`));
  // Every start picture is made, so the button and the window name what is left: end pictures, not pictures again.
  await page.goto("/planner?view=board"); await closeInspector(page);
  await expect(page.locator(".plan-dock-primary")).toHaveText(/^Let it rip · Make end pictures?$/); await snap(page, dir, info, "end-pictures-dock"); await page.locator(".plan-dock-primary").click();
  const confirm = page.getByRole("dialog", { name: "Confirm generation" }); await expect(confirm.getByRole("combobox", { name: "What to make" })).toHaveText(/^End pictures? first$/); await expect(confirm.locator("[data-price-line]").first()).toBeVisible();
  await snap(page, dir, info, "end-pictures-confirm"); await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
  // With its cast attached, a shot is priced on the model it is made on: Kling 4.5 takes no pictures of people, and was passed
  // over in the price alone because of them.
  const cast = { source: { type: "asset", id: ready.shots[2].startImageAssetId }, role: "identity", strength: 1, character: "The musician" };
  await patch(2, { references: [cast] });
  const priced = await (await page.request.get(`/api/usage/estimate?kind=video&shots=1&shotIds=${shots[2]!.id}&durationSec=4`)).json() as { lines: Array<{ label: string; model: string }> };
  // Its "up to" counts HD on the model the shot is finished on, which is its own too, not the default one.
  for (const line of ["Draft", "HD"]) expect(priced.lines.find(row => row.label.startsWith(line))?.model, line).toBe(kling.id);
  // After a camera that moves, only the clip shows where it came to.
  await patch(0, { cameraPresetId: "push-in" }); await patch(1, { endImageAssetId: null }); extras = await open(1);
  await expect(make()).toBeDisabled(); await expect(line()).toHaveText("Make shot 1's clip first. This shot carries on from it."); await line().scrollIntoViewIfNeeded(); await snap(page, dir, info, "end-picture-waits");
});
test("clips made before their pictures are priced as they are made now, and the film's own total from its pictures", async ({ page }) => {
  await seedPlannerPictures(page, "bare"); const { shots } = await plannerState(page) as { shots: Array<{ id: string; startImageAssetId: string }> };
  const cast = { source: { type: "asset", id: shots[0]!.startImageAssetId }, role: "identity", strength: 1, character: "The musician" }, bare = shots[1]!.id;
  const got = await page.request.post("/api/planner", { data: { action: "patch-shot", shotId: bare, patch: { cut: "hard", startFrom: "blank", startImageAssetId: null, references: [cast] } } }); expect(got.ok()).toBe(true);
  const asked: URLSearchParams[] = []; page.on("request", request => { const at = new URL(request.url()); if (at.pathname === "/api/usage/estimate" && at.searchParams.get("kind") === "video" && at.searchParams.get("shotIds")?.includes(bare)) asked.push(at.searchParams); });
  await page.goto("/planner?view=board"); await closeInspector(page); await expect.poll(() => asked.length).toBeGreaterThan(0);
  expect(asked.some(query => query.has("asItIs"))).toBe(false);
  await page.locator(".plan-dock-primary").click(); const confirm = page.getByRole("dialog", { name: "Confirm generation" });
  await pickSelectValue(page, /^What to make$/, "clips");
  await expect(confirm.getByText(/no pictures? yet\. (?:Its clip starts|Their clips start) from/)).toBeVisible();
  await expect.poll(() => asked.at(-1)?.get("asItIs")).toBe("1"); await expect(confirm.locator("[data-price-line]").first()).toBeVisible();
  await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
});
test("with Approve the film on, Watch plays the short free and nothing is made until it is approved", async ({ page }, info) => {
  await plannerSetup(page); await page.goto("/planner?view=board"); await addShots(page, 2); await closeInspector(page);
  const { project, shots } = await plannerState(page);
  for (const [i, shot] of (shots as Array<{ id: string }>).entries()) await page.request.post("/api/planner", { data: { action: "patch-shot", shotId: shot.id, patch: { prompt: `A paper boat, beat ${i + 1}` } } });
  await page.request.post("/api/planner", { data: { action: "set-approve-film", projectId: project.id, on: true } });
  await page.goto("/planner?view=watch");
  // No picture yet: each shot plays as a card with its words, at its length.
  await expect(page.locator("[data-watch-card]")).toContainText("A paper boat, beat 1");
  await expect(page.locator(".plan-dock-primary")).toHaveAttribute("title", "Watch the film and approve it first.");
  await snap(page, shotDir("planner-board-2"), info, "approve-film");
  await page.getByRole("button", { name: "Approve the film", exact: true }).click();
  await expect(page.locator("[data-film-approval]")).toContainText("Film approved");
  await expect(page.locator(".plan-dock-primary")).not.toHaveAttribute("title", "Watch the film and approve it first.");
});

test("the board shows how shots join, turns them to their end pictures, and nothing stands over the dock", async ({ page }, info) => {
  await seedPlannerPictures(page, "joins"); type Row = { id: string; cut: string; startImageAssetId: string | null };
  const shots = async () => (await plannerState(page)).shots as Row[];
  const [first] = await shots();
  expect((await page.request.post("/api/planner", { data: { action: "patch-shot", shotId: first!.id, patch: { endImageAssetId: first!.startImageAssetId } } })).ok()).toBe(true);
  await page.goto("/planner?view=board"); await closeInspector(page);
  const joins = page.locator(".plan-picture-join"); await expect(joins).toHaveCount((await shots()).length - 1);
  const was = (await shots())[1]!;
  await joins.first().click();
  const ask = page.getByRole("dialog"); if (was.startImageAssetId) { await expect(ask).toContainText("stays in Assets"); await ask.getByRole("button", { name: /^(Carry on|Use a cut)$/ }).click(); }
  await expect.poll(async () => (await shots())[1]!.cut).toBe(was.cut === "hard" ? "continue" : "hard");
  await expect(joins.first()).toHaveAccessibleName(was.cut === "hard" ? /carries on from shot 1/ : /starts on a cut/);
  // One shot turns over by itself; the switch turns the whole board and shows both.
  const turn = page.getByRole("group", { name: "Shot 1's picture", exact: true }); await turn.getByRole("button", { name: "End", exact: true }).click(); await expect(turn.getByRole("button", { name: "End", exact: true })).toHaveAttribute("aria-pressed", "true");
  await snap(page, dir, info, "joins");
  const frames = page.getByRole("group", { name: "Pictures on the board", exact: true }); await frames.getByRole("button", { name: "Start and end", exact: true }).click();
  await expect(page.locator(".plan-picture-pair")).toHaveCount((await shots()).length); await expect(turn).toHaveCount(0); await snap(page, dir, info, "start-and-end");
  // Wherever the board is scrolled to, nothing of it stands over the bar with Let it rip.
  for (const mode of ["Start", "Start and end"]) {
    await frames.getByRole("button", { name: mode, exact: true }).scrollIntoViewIfNeeded(); await frames.getByRole("button", { name: mode, exact: true }).click();
    const covered = await page.evaluate(async () => {
      const canvas = document.querySelector(".kit-canvas")!, dock = document.querySelector(".kit-dock-render")!, out: number[] = [];
      for (let top = 0; top <= canvas.scrollHeight - canvas.clientHeight + 11; top += 11) {
        canvas.scrollTop = top; await new Promise(requestAnimationFrame);
        const box = dock.getBoundingClientRect();
        for (let n = 1; n < 24; n++) for (const y of [2, box.height / 2, box.height - 2]) { const hit = document.elementFromPoint(box.left + box.width * n / 24, box.top + y); if (!hit || canvas.contains(hit)) out.push(top); }
      }
      canvas.scrollTop = 0; return out;
    });
    expect(covered, mode).toEqual([]);
  }
  expect(await page.evaluate(() => document.querySelector(".kit-canvas")!.scrollWidth - document.querySelector(".kit-canvas")!.clientWidth)).toBeLessThanOrEqual(0);
});
test("a scene that takes a second shot leaves the other scenes side by side", async ({ page }, info) => {
  await plannerSetup(page); await page.goto("/planner");
  await page.getByLabel("Brief or script", { exact: true }).fill("SCENE 1. A paper boat leaves the harbour at dawn, past the long grey wall and the lighthouse. [plan]\nSCENE 2. The boat meets a storm on open water.\nSCENE 3. The boat rests on a quiet beach.");
  await rip(page); await expect.poll(async () => (await plannerState(page)).shots.length, { timeout: 60_000 }).toBe(3);
  await page.goto("/planner?view=board"); await closeInspector(page);
  const places = () => page.locator(".plan-picture-grid > li:not(.plan-add-picture) .kit-card-picture").evaluateAll(cards => cards.map(card => { const box = card.getBoundingClientRect(); return { x: Math.round(box.left), y: Math.round(box.top) }; }));
  await expect(page.locator(".plan-picture-grid > li:not(.plan-add-picture)")).toHaveCount(3); const before = await places(); await expect(page.locator(".plan-scene")).toHaveCount(0);
  await addShots(page, 1); await closeInspector(page);
  await expect(page.locator(".plan-scene")).toHaveCount(4); await expect(page.getByRole("region", { name: "Scene 3", exact: true }).locator(".plan-picture-join, .kit-card-picture")).not.toHaveCount(0);
  const after = await places(), phone = page.viewportSize()!.width < 900;
  if (phone) expect(after.every((place, n) => !n || place.y > after[n - 1]!.y), "a phone stacks the shots").toBe(true);
  else {
    // Every shot stays in the column the plain grid gave it, and the new one fits on the same row.
    expect(after.slice(0, 3).map(place => place.x)).toEqual(before.map(place => place.x));
    expect(new Set(after.map(place => place.y)).size).toBe(1);
    // A long heading is cut short, not wider than the scene's own pictures.
    const [head, picture] = await page.locator(".plan-scene").first().evaluate(scene => [scene.querySelector("h3")!, scene.querySelector(".kit-card-picture")!].map(el => el.getBoundingClientRect().width));
    expect(head!).toBeLessThanOrEqual(picture! + 1);
  }
  expect(await page.evaluate(() => document.querySelector(".kit-canvas")!.scrollWidth - document.querySelector(".kit-canvas")!.clientWidth)).toBeLessThanOrEqual(0);
  await snap(page, dir, info, "scenes");
  // The new shot has no words: the bar names it, and opens it ready to write.
  await generationOptions(page, /^draft clips$/i);
  const needs = page.getByRole("button", { name: "Shot 4 needs a prompt", exact: true }); await expect(needs).toBeVisible(); await expect(page.locator(".plan-dock-primary")).toBeDisabled(); await snap(page, dir, info, "needs-prompt");
  await needs.click(); await expect(page.locator(".kit-inspector > header")).toContainText("Shot 04"); await expect(page.locator(".kit-inspector").getByRole("textbox").first()).toBeVisible();
});
test("a shot too long for its model is split where it cuts, with one press", async ({ page }, info) => {
  await seedPlannerPictures(page, "split"); const [first, , last] = (await plannerState(page)).shots as Array<{ id: string; startImageAssetId: string }>;
  const does = ["lifts the lid", "wipes the table", "folds a letter", "turns the lamp", "opens the door", "looks back"], angles = does.map(action => ({ sec: 4, size: "medium", camera: "eye level", action: `Mara ${action}` }));
  const prompt = `Mara leaves. Opens with: Mara at the table. Motion: ${does.map((action, i) => `[${i * 4}-${i * 4 + 4}s] Medium shot, eye level: Mara ${action}.`).join(" ")}`;
  const patch = { prompt, durationSec: 24, spec: { subjects: [], beats: angles.map(angle => angle.action), angles, craft: "drama", camera: { motion: "static" }, durationSec: 24, aspect: "16:9", userText: "", model: { provider: "replicate", id: "google/veo-3.1" } } };
  expect((await page.request.post("/api/planner", { data: { action: "patch-shot", shotId: first!.id, patch } })).ok()).toBe(true);
  await page.goto("/planner?view=board"); await closeInspector(page); await generationOptions(page, /^draft clips$/i);
  const bar = page.locator("[data-waits-for]"); await expect(bar).toContainText("Shot 1 cannot be made"); await expect(bar).toContainText("split it into 3 shots"); await expect(page.locator(".plan-dock-primary")).toBeDisabled(); await snap(page, dir, info, "too-long");
  await bar.getByRole("button", { name: "Split shot 1", exact: true }).click();
  await expect.poll(async () => (await plannerState(page)).shots.length).toBe(5);
  const now = (await plannerState(page)).shots as Array<{ id: string; durationSec: number; startImageAssetId: string | null; spec: { angles?: unknown[] } }>;
  expect(now.slice(0, 3).map(shot => [shot.durationSec, shot.spec.angles!.length])).toEqual([[8, 2], [8, 2], [8, 2]]);
  expect(now[0]!.id).toBe(first!.id); expect(now[0]!.startImageAssetId).toBe(first!.startImageAssetId); expect(now[4]!.id).toBe(last!.id);
  await expect(bar.getByRole("button", { name: /^Split/ })).toHaveCount(0); await snap(page, dir, info, "split");
});
test("a price that arrives late moves nothing on the board", async ({ page }) => {
  await plannerSetup(page); await page.goto("/planner?view=board"); await addShots(page, 2);
  let go = () => {}; const held = new Promise<void>(resolve => { go = resolve; });
  await page.route("**/api/usage/estimate**", async route => { await held; await route.continue(); });
  await page.reload(); const drafts = page.locator(".film-stat", { hasText: "Drafts" }); await expect(drafts).toBeVisible(); await expect(drafts).not.toContainText("$");
  const top = async () => (await page.getByRole("button", { name: /^Shot 1:/ }).evaluate(card => card.getBoundingClientRect().top + document.querySelector(".kit-canvas")!.scrollTop));
  const before = await top(); go(); await expect(drafts).toContainText("$", { timeout: 30_000 }); await expect(page.locator(".film-stat", { hasText: "Then HD" })).toContainText("$", { timeout: 30_000 });
  expect(await top()).toBe(before);
});
test("the brief updates only the scene that changed, or starts again and leaves this plan as it is", async ({ page }, info) => {
  await plannerSetup(page); await page.goto("/planner"); const script = "SCENE 1. A paper boat leaves the harbour at dawn. [plan]\nSCENE 2. The boat meets a storm on open water.";
  await page.getByLabel("Brief or script", { exact: true }).fill(script); await rip(page); await expect.poll(async () => (await plannerState(page)).shots.length, { timeout: 60_000 }).toBe(2);
  const before = await plannerState(page); await page.goto("/planner?view=board");
  const open = async () => { await page.locator(".plan-brief-bar").click(); return page.getByRole("dialog", { name: "Brief", exact: true }); };
  let brief = await open(); const update = brief.getByRole("radio", { name: /^Update only what changed/ });
  await expect(update).toBeDisabled(); await expect(update).toContainText("Change a scene above");
  await brief.getByLabel("Brief or script", { exact: true }).fill(script.replace("a storm", "a calm")); await expect(update).toHaveAttribute("aria-checked", "true"); await expect(update).toContainText("Scene 2 is planned again. The other shot stays as it is.");
  await snap(page, dir, info, "brief"); await brief.getByRole("button", { name: "Update scene 2", exact: true }).click(); await expect(brief).toHaveCount(0);
  await expect.poll(async () => (await plannerState(page)).shots[1]?.prompt, { timeout: 60_000 }).toContain("a calm");
  const updated = await plannerState(page); expect(updated.project.id).toBe(before.project.id); expect(updated.shots[0]).toMatchObject({ id: before.shots[0].id, prompt: before.shots[0].prompt });
  await expect(page.locator(".plan-brief-bar")).toContainText("Edit or start again"); await expect(page.locator(".plan-dock-primary")).toBeEnabled({ timeout: 30_000 });
  brief = await open(); await brief.getByRole("button", { name: "Start again", exact: true }).click(); await expect(brief).toHaveCount(0);
  await expect.poll(async () => (await plannerState(page)).project.id, { timeout: 60_000 }).not.toBe(before.project.id);
  const kept = await (await page.request.get(`/api/planner?project=${before.project.id}`)).json(); expect(kept.shots.map((shot: { id: string }) => shot.id)).toEqual(updated.shots.map((shot: { id: string }) => shot.id));
});
