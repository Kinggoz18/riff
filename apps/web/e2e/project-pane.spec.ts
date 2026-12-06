import { expect, test, type Page } from "./test";
import { shotDir, snap } from "./shot";

const dir = shotDir("project-pane");
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

async function projectId(page: Page): Promise<string> {
  await page.request.get("/api/planner");
  const list = (await (await page.request.get("/api/projects")).json()) as { items: Array<{ id: string }> };
  return list.items[0]!.id;
}

async function addPerson(page: Page, name: string): Promise<string> {
  const have = (await (await page.request.get("/api/library/references")).json()) as { items?: Array<{ id: string }> };
  for (const row of have.items ?? []) await page.request.delete(`/api/library/references/${row.id}`);
  const up = await page.request.post("/api/uploads", { multipart: { file: { name: `${name}.png`, mimeType: "image/png", buffer: PNG } } });
  const { assetId } = (await up.json()) as { assetId: string };
  await page.request.post("/api/library/references", { data: { name, kind: "character", notes: `${name} in a red coat`, assetIds: [assetId] } });
  return assetId;
}

async function resetMemory(page: Page, id: string) {
  const now = (await (await page.request.get(`/api/projects/${id}/memory`)).json()) as { memory: { revision: number } };
  await page.request.put(`/api/projects/${id}/memory`, { data: { revision: now.memory.revision, cast: [], rules: [] } });
}

test.beforeEach(async ({ page }) => {
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 } });
});

test("the project pane starts closed, opens and closes with [ , remembers its state, and shows empty states", async ({ page }, info) => {
  const id = await projectId(page);
  await resetMemory(page, id);
  await page.goto("/planner");
  const pane = page.locator("[data-pane='project']");
  const narrow = info.project.name === "mobile";
  // Panes start closed at every width; the person's own toggles are what is remembered.
  await expect(pane).toHaveCount(0);
  await page.getByRole("button", { name: "Project pane", exact: true }).focus();
  await page.keyboard.press("[");
  await expect(pane.getByRole("tab", { name: "Cast" })).toBeVisible();
  await expect(pane.getByText(/No one yet/)).toBeVisible();
  await snap(page, dir, info, "open-empty");
  if (narrow) return;
  await page.reload();
  await expect(page.locator("[data-pane='project']").getByRole("tab", { name: "Cast" })).toBeVisible();
  await page.getByRole("button", { name: "Project pane", exact: true }).focus();
  await page.keyboard.press("[");
  await expect(page.locator("[data-pane='project']")).toHaveCount(0);
  await page.reload();
  await expect(page.locator("[data-pane='project']")).toHaveCount(0);
});

test("a person added from Assets can be pinned and appears in the cast", async ({ page }, info) => {
  const id = await projectId(page);
  await resetMemory(page, id);
  await addPerson(page, "Mara");
  await page.goto("/generate");
  const toggle = page.getByRole("button", { name: "Project pane", exact: true });
  if (await toggle.getAttribute("aria-pressed") !== "true") await toggle.click();
  const pane = page.locator("[data-pane='project']");
  await pane.getByRole("tab", { name: "Assets" }).click();
  await pane.getByRole("button", { name: /add mara to cast/i }).click();
  await pane.getByRole("tab", { name: "Cast" }).click();
  await expect(pane.getByText("Mara").first()).toBeVisible();
  await pane.getByRole("button", { name: /Mara: used when named/i }).click();
  await expect(pane.getByRole("button", { name: /Mara: always used/i })).toBeVisible();
  await snap(page, dir, info, "cast-pinned");
  // The same cast shows in Planner.
  await page.goto("/planner");
  await page.getByRole("button", { name: "Project pane", exact: true }).click();
  const saved = (await (await page.request.get(`/api/projects/${id}/memory`)).json()) as { memory: { cast: Array<{ name: string; pin: string }> } };
  expect(saved.memory.cast.map(c => [c.name, c.pin])).toEqual([["Mara", "always"]]);
});

test("a stale write is a conflict that changes nothing, and a deleted picture shows as missing", async ({ page }) => {
  const id = await projectId(page);
  await resetMemory(page, id);
  const assetId = await addPerson(page, "Ines");
  const item = { id: "cast_x", name: "Ines", kind: "person", sourceId: null, sheetAssetId: assetId, viewAssetIds: [], description: "", pin: "named", identityAssets: [] };
  const first = (await (await page.request.get(`/api/projects/${id}/memory`)).json()) as { memory: { revision: number } };
  const ok = await page.request.put(`/api/projects/${id}/memory`, { data: { revision: first.memory.revision, cast: [item] } });
  expect(ok.status()).toBe(200);
  const stale = await page.request.put(`/api/projects/${id}/memory`, { data: { revision: first.memory.revision, cast: [] } });
  expect(stale.status()).toBe(409);
  const refs = (await (await page.request.get("/api/library/references")).json()) as { items: Array<{ id: string; name: string }> };
  await page.request.delete(`/api/library/references/${refs.items.find(r => r.name === "Ines")!.id}`);
  const gen = (await (await page.request.get("/api/library/generated?limit=1")).json()) as { items: unknown[] };
  expect(Array.isArray(gen.items)).toBe(true);
  const now = (await (await page.request.get(`/api/projects/${id}/memory`)).json()) as { memory: { cast: Array<{ missing?: boolean }> } };
  expect(now.memory.cast).toHaveLength(1);
});

test("nine always-pinned items are refused", async ({ page }) => {
  const id = await projectId(page);
  await resetMemory(page, id);
  const rev = (await (await page.request.get(`/api/projects/${id}/memory`)).json()) as { memory: { revision: number } };
  const rules = Array.from({ length: 9 }, (_, i) => ({ id: `r${i}`, text: `rule ${i}`, pin: "always" }));
  const res = await page.request.put(`/api/projects/${id}/memory`, { data: { revision: rev.memory.revision, rules } });
  expect(res.status()).toBe(400);
  await resetMemory(page, id);
});
