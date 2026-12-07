import { readFileSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "./test";
import { fakeStillBytes } from "../../../packages/core/src/provider/fake/still";
import { fakeClipBytes } from "../../../packages/core/src/provider/fake/clip";
import { closeEditorControls, createSection, exportEditor, openEditorControls, shotDir, snap } from "./shot";
const dir = shotDir("workspace-foundation");

async function setup(page: Page) {
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" } } });
}
async function editor(page: Page, fail = false) {
  let trimInMs = 0;
  let revision = 0;
  let current = "project-a";
  let exported = false;
  let holdRead = false;
  let releaseRead: (() => void) | undefined;
  let release: (() => void) | undefined;
  const posts: Array<Record<string, unknown>> = [];
  await page.route("**/api/projects", route => route.fulfill({ json: { items: [
    { id: "project-a", title: "Alpha" }, { id: "project-b", title: "Beta" },
  ] } }));
  await page.route("**/api/planner", async route => {
    const body = route.request().method() === "POST" ? route.request().postDataJSON() : null;
    if (body?.action !== "select-project") { await route.fallback(); return; }
    current = body.projectId;
    posts.push(body);
    await route.fulfill({ json: { ok: true } });
  });
  await page.route("**/api/media/asset-a*", route => route.fulfill({ contentType: route.request().url().includes("poster=1") ? "image/png" : "video/mp4", body: Buffer.from(route.request().url().includes("poster=1") ? fakeStillBytes() : fakeClipBytes()) }));
  await page.route("**/api/editor*", async route => {
    if (route.request().method() === "GET") {
      const data = { sequenceRevision: revision, project: { id: current, title: current === "project-a" ? "Alpha" : "Beta" }, projects: [{ id: "project-a", title: "Alpha" }, { id: "project-b", title: "Beta" }], shots: [{ id: "shot-a", projectId: current, title: "Walking", prompt: "Walk", durationMs: 4000, durationSec: 4, assetId: "asset-a", block: "done", markup: [], takes: [], trimInMs, trimOutMs: null, cameraPresetId: null, quality: "draft" }], jobs: [], canGenerate: false, stitchAssetId: exported ? "asset-a" : null };
      if (holdRead) { holdRead = false; await new Promise<void>(resolve => { releaseRead = resolve; }); }
      await route.fulfill({ json: data });
      return;
    }
    const body = route.request().postDataJSON(); posts.push(body);
    if (body.action === "sequence-edit" && body.edit?.action === "trim") {
      if (fail) { await route.fulfill({ status: 503, json: { message: "The changes could not be saved.", hint: "Try again." } }); return; }
      if (posts.length === 1) await new Promise<void>(resolve => { release = resolve; });
      if (body.expectedRevision !== revision) { await route.fulfill({ status: 409, json: { message: "The edit changed in another window.", hint: "Reload the sequence before saving." } }); return; }
      trimInMs = body.edit.trimInMs; revision++;
    }
    if (body.action === "select-project") current = body.projectId;
    if (body.action === "export") exported = true;
    await route.fulfill({ json: { ok: true, revision } });
  });
  // The page renders its first view from the server's own data. Naming a project the server does not have leaves the first read to
  // the Editor, which is the read this test serves.
  await page.goto("/editor?project=project-a");
  await openEditorControls(page, "Clip");
  await expect(page.getByLabel("In", { exact: true })).toBeVisible();
  return { posts, advanceRemote: (value: number) => { trimInMs = value; revision++; }, holdRead: () => { holdRead = true; }, readHeld: () => Boolean(releaseRead), releaseRead: () => releaseRead?.(), release: () => release?.(), recover: () => { fail = false; } };
}

test("trim writes coalesce and export waits for the latest acknowledgement", async ({ page }, info) => {
  await setup(page);
  const state = await editor(page);
  await page.getByLabel("In", { exact: true }).fill("50");
  await expect.poll(() => state.posts.length).toBe(1);
  await page.getByLabel("In", { exact: true }).fill("100"); await page.getByLabel("In", { exact: true }).fill("150");
  await expect(page.locator('[data-save-state="saving"]')).toBeVisible();
  await exportEditor(page);
  expect(state.posts).toHaveLength(1);
  state.release();
  await expect.poll(() => state.posts.map(row => row.action)).toEqual(["sequence-edit", "sequence-edit", "export"]);
  expect(state.posts[1]).toMatchObject({ projectId: "project-a", edit: { action: "trim", clipId: "shot-a", trimInMs: 150 } });
  await openEditorControls(page, "Clip");
  await expect(page.getByLabel("In", { exact: true })).toHaveValue("150");
  await closeEditorControls(page);
  await expect(page.getByRole("button", { name: /^export$/i })).toBeEnabled();
  await snap(page, dir, info, "editor-ordered-save");
});

test("failed saves retain edits and block export/project switching until explicit recovery", async ({ page }) => {
  await setup(page);
  const state = await editor(page, true);
  await page.getByLabel("In", { exact: true }).fill("50");
  await expect(page.getByText("Save failed", { exact: true })).toBeVisible();
  await exportEditor(page);
  const project = page.getByRole("button", { name: "Project Alpha", exact: true });
  await project.click();
  const projects = page.getByRole("dialog", { name: "Projects", exact: true });
  await projects.getByRole("option", { name: "Beta", exact: true }).click();
  await expect(projects.getByRole("option", { name: /Alpha/ })).toHaveAttribute("aria-selected", "true");
  expect(state.posts.map(row => row.action)).toEqual(["sequence-edit"]);
  await projects.getByRole("button", { name: "Close", exact: true }).click();
  await openEditorControls(page, "Clip");
  await expect(page.getByLabel("In", { exact: true })).toHaveValue("50");
  await closeEditorControls(page);
  state.recover();
  await page.getByRole("button", { name: "Save again", exact: true }).click();
  await expect(page.locator('[data-save-state="saved"]')).toBeVisible();
  await project.click();
  await page.keyboard.press("Escape");
  await expect(project).toBeFocused();
  await project.click();
  await projects.getByRole("option", { name: "Beta", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Project Beta", exact: true })).toBeVisible();
  expect(state.posts.map(row => row.action)).toEqual(["sequence-edit", "sequence-edit", "select-project"]);
});

test("reference dialog contains focus, supports keyboard roles and nested preview", async ({ page }, info) => {
  await setup(page);
  await page.route("**/api/library/references*", route => route.fulfill({ json: { items: [], nextCursor: null } }));
  await page.goto("/generate?section=look");
  await createSection(page, "Cast & references");
  const trigger = page.getByRole("button", { name: "References", exact: true });
  await trigger.click();
  const picker = page.getByRole("dialog", { name: "References", exact: true });
  await expect(picker).toBeVisible();
  for (let n = 0; n < 12; n++) { await page.keyboard.press("Tab"); expect(await page.evaluate(() => document.activeElement?.closest("dialog")?.getAttribute("aria-labelledby"))).toBe("picker-title"); }
  await picker.getByRole("tab", { name: "Uploads" }).click();
  const uploaded = page.waitForResponse(response => new URL(response.url()).pathname === "/api/uploads" && response.request().method() === "POST");
  await picker.locator('input[type="file"]').setInputFiles({ name: "Face.png", mimeType: "image/png", buffer: readFileSync(join(process.cwd(), "packages/local/src/face-track/fixtures/synthetic-face.png")) });
  expect((await uploaded).ok()).toBe(true);
  await expect(picker.getByRole("button", { name: "Use 1", exact: true })).toBeEnabled();
  const role = picker.getByRole("combobox").first();
  await role.focus(); await page.keyboard.press("End"); await page.keyboard.press("Enter");
  await expect(role).toBeFocused(); await expect(role).toHaveText(/Colour/);
  await role.press("ArrowDown");
  const options = await new AxeBuilder({ page }).include('[role="listbox"]').withRules(["aria-required-children", "aria-valid-attr-value", "color-contrast"]).analyze();
  expect(options.violations).toEqual([]);
  await page.keyboard.press("Escape"); await expect(picker).toBeVisible();
  await picker.getByRole("button", { name: /^preview/i }).click();
  const preview = page.getByRole("dialog", { name: /^preview/i });
  await expect(preview).toBeVisible();
  await page.keyboard.press("Escape"); await expect(preview).toHaveCount(0); await expect(picker).toBeVisible();
  const results = await new AxeBuilder({ page }).include('dialog[open]').withRules(["color-contrast", "aria-valid-attr-value", "aria-required-children"]).analyze();
  expect(results.violations).toEqual([]);
  await snap(page, dir, info, "reference-dialog");
  await page.keyboard.press("Escape"); await expect(picker).toHaveCount(0); await expect(trigger).toBeFocused();
});

test("shared dialog remains bounded at intermediate and large widths with reduced motion", async ({ page }) => {
  await setup(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/generate?section=look");
  for (const width of [1024, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await createSection(page, "Cast & references");
    await page.getByRole("button", { name: "References", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "References", exact: true });
    await expect(dialog).toBeVisible();
    const box = await dialog.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0); expect(box!.x + box!.width).toBeLessThanOrEqual(width);
    expect(box!.y).toBeGreaterThanOrEqual(0); expect(box!.y + box!.height).toBeLessThanOrEqual(900);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  }
});


test("a late read from the previous project cannot replace the selected project", async ({ page }) => {
  await setup(page);
  const state = await editor(page);
  state.holdRead();
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect.poll(state.readHeld).toBe(true);
  await closeEditorControls(page);
  await page.getByRole("button", { name: "Project Alpha", exact: true }).click();
  const beta = page.getByRole("dialog", { name: "Projects", exact: true }).getByRole("option", { name: "Beta", exact: true });
  await beta.focus();
  await page.keyboard.press("Enter");
  const project = page.getByRole("button", { name: "Project Beta", exact: true });
  await expect(project).toBeVisible();
  state.releaseRead();
  await expect(page).toHaveURL(/project=project-b/);
  await expect(project).toBeVisible();
});

test("a read started before a save is not reused by the export acknowledgement", async ({ page }) => {
  await setup(page);
  const state = await editor(page);
  state.holdRead();
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect.poll(state.readHeld).toBe(true);
  await page.getByLabel("In", { exact: true }).fill("50");
  await expect.poll(() => state.posts.length).toBe(1);
  state.release();
  await expect(page.locator('[data-save-state="saved"]')).toBeVisible();
  await exportEditor(page);
  await expect(page.getByRole("button", { name: /^export$/i })).toBeEnabled();
  await openEditorControls(page, "Clip");
  await expect(page.getByLabel("In", { exact: true })).toHaveValue("50");
  state.releaseRead();
  await expect(page.getByLabel("In", { exact: true })).toHaveValue("50");
});


test("conflicting trims recover by explicit reload/save or confirmed discard", async ({ page }, info) => {
  await setup(page);
  const state = await editor(page);
  state.advanceRemote(900);
  await page.getByLabel("In", { exact: true }).fill("50");
  await expect.poll(() => state.posts.length).toBe(1); state.release();
  await expect(page.getByText("Save failed", { exact: true })).toBeVisible();
  await expect(page.getByLabel("In", { exact: true })).toHaveValue("50");
  await snap(page, shotDir("workspace-foundation-2"), info, "save-conflict");
  await closeEditorControls(page);
  await page.getByRole("button", { name: "Reload edit", exact: true }).click();
  await expect(page.getByRole("button", { name: "Save again", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Save again", exact: true }).click();
  await expect(page.locator('[data-save-state="saved"]')).toBeVisible();
  state.advanceRemote(1900);
  await openEditorControls(page, "Clip");
  await page.getByLabel("In", { exact: true }).fill("100");
  await expect(page.getByText("Save failed", { exact: true })).toBeVisible();
  await closeEditorControls(page);
  await page.getByRole("button", { name: "Discard unsaved changes", exact: true }).click();
  const confirm = page.getByRole("dialog", { name: "Discard unsaved changes?", exact: true });
  await snap(page, shotDir("workspace-foundation-2"), info, "discard-edit");
  await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
  await openEditorControls(page, "Clip");
  await expect(page.getByLabel("In", { exact: true })).toHaveValue("100");
  await closeEditorControls(page);
  await page.getByRole("button", { name: "Discard unsaved changes", exact: true }).click();
  await confirm.getByRole("button", { name: "Discard changes", exact: true }).click();
  await openEditorControls(page, "Clip");
  await expect(page.getByLabel("In", { exact: true })).toHaveValue("1900");
  await expect(page.locator('[data-save-state="saved"]')).toBeVisible();
  expect(state.posts).toHaveLength(3);
});
