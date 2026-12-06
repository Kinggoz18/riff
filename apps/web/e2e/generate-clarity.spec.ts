import { createSection, closeCreateInspector, createLook, createKind, createTakeMenu, createReview } from "./shot";
import { test, expect } from "./test";
import { openInspector, snap, shotDir } from "./shot";
const dir = shotDir("generate-clarity");
async function setup(page: import("./test").Page) {
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, replicateKey: "fake-token", falKey: "fake-token" } });
}
test("Generate infers the path and shows only relevant optional controls", async ({ page }, info) => {
  await setup(page); await page.goto("/generate");
  await expect(page.getByText("Starting point", { exact: true })).toHaveCount(0);
  await page.getByLabel(/^prompt$/i).fill("A guitarist playing on stage");
  await expect(page.getByRole("button", { name: /^let it rip$/i })).toBeEnabled();
  await createSection(page, "Cast & references"); await createSection(page, "Frames"); await createLook(page);
  await expect(page.getByLabel("Use a start frame", { exact: true })).not.toBeChecked();
  await expect(page.getByRole("button", { name: "Start frame", exact: true })).toHaveCount(0);
  await snap(page, dir, info, "optional-look");
  await createSection(page, "Frames"); await createSection(page, "Advanced"); await createSection(page, "Shot");
  await expect(page.getByRole("combobox", { name: "Motion guide", exact: true })).toHaveCount(0);
  await closeCreateInspector(page);
  await createKind(page, "still");
  await expect(page.getByRole("tab", { name: "Motion", exact: true })).toHaveCount(0);
});
test("avatar selection excludes pictures, styles and start frames in Generate and Recast", async ({ page }, info) => {
  await setup(page);
  await page.route("**/api/library/avatars?*", route => route.fulfill({ json: { items: [{ id: "avatar-a", name: "Alex", locked: true, views: [{ id: "view-a", label: "Sheet", assetId: "sheet-a", position: 0 }] }, { id: "avatar-b", name: "Sam", locked: true, views: [{ id: "view-b", label: "Sheet", assetId: "sheet-b", position: 0 }] }] } }));
  await page.route("**/api/library/references?*", route => route.fulfill({ json: { items: [{ id: "ref-a", name: "Photo", kind: "character", assetIds: ["photo-a"], notes: "" }] } }));
  await page.route("**/api/media/**", route => route.fulfill({ path: "apps/web/public/styles/cel.webp", contentType: "image/webp" }));
  for (const path of ["/generate?section=look", "/recast"]) {
    await page.goto(path);
    if (path.startsWith("/generate")) {
      await createLook(page);
      await page.getByRole("button", { name: "Cel", exact: true }).click();
      await createSection(page, "Cast & references");
      await page.getByRole("button", { name: "References", exact: true }).click();
    }
    else await page.getByRole("button", { name: "Add cast, products or outfits", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "References", exact: true });
    await dialog.getByRole("tab", { name: "Avatars", exact: true }).click();
    await dialog.getByRole("button", { name: /Alex/ }).click();
    await dialog.getByRole("button", { name: /Sam/ }).click();
    await dialog.getByRole("tab", { name: "Library", exact: true }).click();
    // Avatars go with other people's pictures, settings and objects now; only a style is kept away from them.
    await expect(dialog.getByRole("button", { name: /Photo/ })).toBeEnabled();
    await expect(dialog.getByText("Avatars can go with settings, objects and other people, but not a style", { exact: false })).toBeVisible();
    await dialog.getByRole("button", { name: "Use 2", exact: true }).click();
    if (path.startsWith("/generate")) {
      await expect(page.getByText("Avatars keep their saved look.", { exact: false })).toBeVisible();
      await expect(page.getByLabel("Use a start frame", { exact: true })).toHaveCount(0);
      await expect(page.getByRole("button", { name: /Cel/ })).toHaveCount(0);
    } else {
      // The modes are in the inspector, which starts closed: open it so "no Restyle with avatars" is a real check.
      await openInspector(page);
      await expect(page.getByRole("tab", { name: "Restyle", exact: true })).toHaveCount(0);
    }
    await snap(page, dir, info, path.startsWith("/generate") ? "avatar-look" : "avatar-recast");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
});
test("successful draft exposes HD and recovers from missing QA without a generation", async ({ page }, info) => {
  await setup(page);
  let approved = false; let submits = 0;
  await page.route("**/api/jobs?*", route => route.fulfill({ json: { items: [{ id: "draft-a", kind: "video", displayName: "Guitar solo", status: "succeeded", payload: { prompt: "A guitarist playing on stage", quality: "draft", durationSec: 4 }, result: { assetId: "clip-a", artifactSha256: "frozen", resolution: "480p" }, qa: { status: approved ? "approved" : "unreadable", identity: null, style: null, motion: null, floor: 70, take: 1, maxReshoots: 2, autoReshoot: false }, createdAt: "2026-10-27T10:00:00Z" }] } }));
  await page.route("**/api/jobs/draft-a", route => { approved = route.request().postDataJSON()?.action === "use-take"; return route.fulfill({ json: { status: "approved" } }); });
  await page.route("**/api/jobs", route => { submits++; return route.fulfill({ status: 400, json: { message: "Unexpected generation" } }); });
  await page.route("**/api/library/generated/clip-a", route => route.fulfill({ json: { name: "Guitar solo", named: true } }));
  await page.route("**/api/media/**", route => route.fulfill({ path: "apps/web/public/styles/cel.webp", contentType: "image/webp" }));
  await page.goto("/generate");
  const card = await createReview(page);
  await expect(card.getByRole("button", { name: "Make it HD", exact: true })).toHaveCount(0);
  await card.getByRole("button", { name: "Use this take", exact: true }).click();
  await expect(card.getByRole("button", { name: "Make it HD", exact: true })).toBeEnabled();
  expect(submits).toBe(0);
  await snap(page, dir, info, "draft-ready");
  const menu = await createTakeMenu(page);
  await menu.getByRole("button", { name: "Rename", exact: true }).click();
  await expect(menu.getByLabel("Media name", { exact: true })).toHaveValue("Guitar solo");
  await snap(page, dir, info, "draft-rename");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
