import { expect, test } from "./test";
import sharp from "sharp";
import AxeBuilder from "@axe-core/playwright";
import { pickSelect, shotDir, snap } from "./shot";
test.use({ actionTimeout: 10_000 });
const dir = shotDir("library-cutout");

async function seed(page: import("./test").Page, name: string, backdrop: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160"><rect width="100%" height="100%" fill="${backdrop}"/><circle cx="80" cy="80" r="40" fill="#d01030"/></svg>`;
  const buffer = await sharp(Buffer.from(svg)).png().toBuffer();
  const up = await page.request.post("/api/uploads", { multipart: { file: { name: `${name}.png`, mimeType: "image/png", buffer } } });
  const uploaded = (await up.json()) as { assetId?: string };
  expect(uploaded.assetId).toBeTruthy();
  const ref = await page.request.post("/api/library/references", { data: { name, kind: "object", notes: "", assetIds: [uploaded.assetId] } });
  expect(ref.ok()).toBe(true);
  return uploaded.assetId!;
}

test("Remove background previews a cutout, saves it as a new PNG in Generated and leaves the original", async ({ page }, info) => {
  test.setTimeout(90_000);
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" } } });
  const name = `Plain backdrop ${Date.now()}`;
  const assetId = await seed(page, name, "#f2f2f2");
  await page.goto("/library");
  await page.getByRole("button", { name: `${name} Object`, exact: true }).click();
  await page.getByRole("button", { name: `Actions for ${name}`, exact: true }).click();
  await page.getByRole("menuitem", { name: "Remove background", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Remove background", exact: true });
  await expect(dialog).toBeVisible();
  // Nothing starts on its own: the dialog says what to press, and the cutout waits for it.
  await expect(dialog.locator("[data-cutout-next]")).toContainText("Press Remove background");
  await expect(dialog.getByRole("img", { name: "Background removed", exact: true })).toHaveCount(0);
  await snap(page, dir, info, "cutout-waiting");
  await dialog.getByRole("button", { name: "Remove background", exact: true }).click();
  await expect(dialog.getByRole("img", { name: "Background removed", exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(dialog.locator("[data-cutout-next]")).toContainText("Save the cutout");
  await expect(dialog.getByText("Nothing is spent")).toBeVisible();
  await snap(page, dir, info, "cutout-dialog");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await dialog.getByRole("button", { name: "Save cutout", exact: true }).click();
  await expect(dialog.locator("[data-cutout-saved]")).toContainText(`${name} cutout`);
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  const listed = (await (await page.request.get("/api/library/generated?limit=200&kind=still")).json()) as { items: Array<{ id: string; name?: string; assetId?: string }> };
  const saved = listed.items.find(row => (row.name ?? "").startsWith(`${name} cutout`));
  expect(saved, JSON.stringify(listed.items.map(row => row.name))).toBeTruthy();
  const bytes = await (await page.request.get(`/api/media/${saved!.assetId ?? saved!.id}`)).body();
  const raw = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  expect(raw.data[3]).toBe(0); // corner is transparent
  expect(raw.data[(80 * raw.info.width + 80) * 4 + 3]).toBe(255); // subject is opaque
  expect((await page.request.get(`/api/media/${assetId}`)).ok()).toBe(true);
});

test("edge sliders change the saved cutout: tighter removes subject pixels, softer blends the edge", async ({ page }) => {
  test.setTimeout(90_000);
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" } } });
  const name = `Refine ${Date.now()}`;
  await seed(page, name, "#f2f2f2");
  const save = async (feather: string, choke: string) => {
    await page.goto("/library");
    await page.getByRole("button", { name: `${name} Object`, exact: true }).click();
    await page.getByRole("button", { name: `Actions for ${name}`, exact: true }).click();
    await page.getByRole("menuitem", { name: "Remove background", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Remove background", exact: true });
    await dialog.getByRole("button", { name: "Remove background", exact: true }).click();
    await expect(dialog.getByRole("img", { name: "Background removed", exact: true })).toBeVisible({ timeout: 20_000 });
    if (feather !== "None") await pickSelect(page, /^soften edge$/i, new RegExp(`^${feather}$`));
    if (choke !== "As cut") await pickSelect(page, /^edge position$/i, new RegExp(`^${choke}$`));
    await expect(dialog.getByRole("img", { name: "Background removed", exact: true })).toBeVisible({ timeout: 20_000 });
    await dialog.getByRole("button", { name: "Save cutout", exact: true }).click();
    await expect(dialog.locator("[data-cutout-saved]")).toContainText(`${name} cutout`);
    const listed = (await (await page.request.get("/api/library/generated?limit=200&kind=still")).json()) as { items: Array<{ id: string; name?: string; assetIds?: string[] }> };
    const newest = listed.items.filter(row => (row.name ?? "").startsWith(`${name} cutout`))[0]!;
    const raw = await sharp(await (await page.request.get(`/api/media/${newest.assetIds?.[0] ?? newest.id}`)).body()).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    let opaque = 0, partial = 0;
    for (let i = 3; i < raw.data.length; i += 4) { if (raw.data[i]! > 250) opaque++; else if (raw.data[i]! > 5) partial++; }
    return { opaque, partial };
  };
  const plain = await save("None", "As cut");
  const tight = await save("None", "Tighter · 2 px");
  const soft = await save("3 px", "As cut");
  expect(tight.opaque).toBeLessThan(plain.opaque);
  expect(soft.partial).toBeGreaterThan(plain.partial);
});

test("a busy background is refused with a plain reason and nothing is saved", async ({ page }) => {
  test.setTimeout(90_000);
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" } } });
  const noise = Buffer.alloc(96 * 96 * 3); for (let i = 0; i < noise.length; i++) noise[i] = (i * 2654435761) % 251;
  const buffer = await sharp(noise, { raw: { width: 96, height: 96, channels: 3 } }).png().toBuffer();
  const up = await page.request.post("/api/uploads", { multipart: { file: { name: "busy.png", mimeType: "image/png", buffer } } });
  const { assetId } = (await up.json()) as { assetId: string };
  const name = `Busy ${Date.now()}`;
  await page.request.post("/api/library/references", { data: { name, kind: "object", notes: "", assetIds: [assetId] } });
  await page.goto("/library");
  await page.getByRole("button", { name: `${name} Object`, exact: true }).click();
  await page.getByRole("button", { name: `Actions for ${name}`, exact: true }).click();
  await page.getByRole("menuitem", { name: "Remove background", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Remove background", exact: true });
  await dialog.getByRole("button", { name: "Remove background", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("not plain enough", { timeout: 20_000 });
  // No cutout to save; it can be tried again, or with the model.
  await expect(dialog.getByRole("button", { name: "Save cutout", exact: true })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Remove background", exact: true })).toBeEnabled();
  await pickSelect(page, /^Strength$/, /^Strong$/);
  await expect(dialog.getByRole("alert")).toBeVisible();
  const res = await page.request.post("/api/library/cutout", { data: { assetId, strength: "medium" } });
  expect(res.status()).toBe(400);
});

test("AI background removal sends the picture to the model, shows a price first and saves the result", async ({ page }) => {
  test.setTimeout(120_000);
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, replicateKey: "fake-token", falKey: "fake-token", modelRoles: { image: "replicate:bytedance/seedream-4.5" } } });
  const noise = Buffer.alloc(96 * 96 * 3); for (let i = 0; i < noise.length; i++) noise[i] = (i * 2654435761) % 251;
  const buffer = await sharp(noise, { raw: { width: 96, height: 96, channels: 3 } }).png().toBuffer();
  const up = await page.request.post("/api/uploads", { multipart: { file: { name: "busy2.png", mimeType: "image/png", buffer } } });
  const { assetId } = (await up.json()) as { assetId: string };
  const name = `Busy model ${Date.now()}`;
  await page.request.post("/api/library/references", { data: { name, kind: "object", notes: "", assetIds: [assetId] } });
  await page.goto("/library");
  await page.getByRole("button", { name: `${name} Object`, exact: true }).click();
  await page.getByRole("button", { name: `Actions for ${name}`, exact: true }).click();
  await page.getByRole("menuitem", { name: "Remove background", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Remove background", exact: true });
  await dialog.getByRole("button", { name: "Remove background", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("not plain enough", { timeout: 20_000 });
  await dialog.getByRole("button", { name: "Use the model instead", exact: true }).click();
  await expect(dialog.getByRole("radio", { name: /AI background removal/ })).toBeChecked();
  await expect(dialog.locator("[data-price-line]")).toContainText(/About|No price listed/, { timeout: 20_000 });
  await dialog.getByRole("button", { name: "Let it rip", exact: true }).click();
  // While it works, the panel says so and counts the time.
  await expect(dialog.locator("[data-cutout-working]").or(dialog.locator("[data-cutout-saved]"))).toBeVisible();
  await expect(dialog.locator("[data-cutout-saved]")).toContainText(`${name} cutout`, { timeout: 60_000 });
  await expect(dialog.getByRole("img", { name: "Background removed", exact: true })).toBeVisible();
  const listed = (await (await page.request.get("/api/library/generated?limit=200&kind=still")).json()) as { items: Array<{ name?: string }> };
  expect(listed.items.some(row => (row.name ?? "").startsWith(`${name} cutout`))).toBe(true);
  const usage = await (await page.request.get("/api/usage")).text();
  expect(usage.length).toBeGreaterThan(2);
});

test("video matting saves a transparent WebM clip that Editor can use as an overlay", async ({ page }) => {
  test.setTimeout(180_000);
  const { spawnSync } = await import("node:child_process");
  const { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const ffmpeg = [join(process.cwd(), "node_modules/ffmpeg-static/ffmpeg"), join(process.cwd(), "packages/local/node_modules/ffmpeg-static/ffmpeg")].find(existsSync) ?? "ffmpeg";
  const scratch = mkdtempSync(join(tmpdir(), "agent-matte-"));
  try {
    await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, replicateKey: "fake-token", falKey: "fake-token", modelRoles: { image: "replicate:bytedance/seedream-4.5" } } });
    const clip = join(scratch, "Dancer.mp4");
    expect(spawnSync(ffmpeg, ["-y", "-f", "lavfi", "-i", "testsrc=duration=3:size=128x72:rate=25", "-f", "lavfi", "-i", "sine=frequency=440:duration=3", "-pix_fmt", "yuv420p", "-shortest", clip]).status).toBe(0);
    const up = await page.request.post("/api/uploads", { multipart: { file: { name: "Dancer.mp4", mimeType: "video/mp4", buffer: readFileSync(clip) } } });
    const { assetId } = (await up.json()) as { assetId: string };
    expect(assetId).toBeTruthy();
    const queued = await page.request.post("/api/library/cutout", { data: { assetId, mode: "model", media: "video", name: "Dancer", again: true } });
    expect(queued.ok(), await queued.text()).toBe(true);
    const { jobId } = (await queued.json()) as { jobId: string };
    let result: { assetId?: string } | null = null;
    await expect.poll(async () => { const job = (await (await page.request.get(`/api/jobs/${jobId}`)).json()) as { status: string; result?: { assetId?: string }; error?: { message: string } }; if (job.status === "failed") throw new Error(job.error?.message ?? "failed"); result = job.result ?? null; return job.status; }, { timeout: 120_000 }).toBe("succeeded");
    const matteId = result!.assetId!;
    const media = await page.request.get(`/api/media/${matteId}`);
    expect(media.headers()["content-type"]).toContain("video/webm");
    const file = join(scratch, "matte.webm"); writeFileSync(file, await media.body());
    const probe = spawnSync(ffmpeg, ["-hide_banner", "-i", file], { encoding: "utf8" });
    expect(probe.stderr).toMatch(/alpha_mode\s*:\s*1/);
    const added = await page.request.post("/api/editor", { data: { action: "add-clip", assetId, name: "Dancer", groupId: "group_01TESTTESTTESTTESTTESTTEST" } });
    expect(added.ok(), await added.text()).toBe(true);
    const editor = (await (await page.request.get("/api/editor")).json()) as { media: Array<{ assetId: string; title: string }> };
    expect(editor.media.some(item => item.assetId === matteId && /cutout/.test(item.title))).toBe(true);
    await page.goto("/library/generated?kind=clip");
    await page.getByRole("button", { name: /^Dancer cutout/ }).first().click();
    await page.getByRole("button", { name: /^Actions for Dancer cutout/ }).first().click();
    await page.getByRole("menuitem", { name: "Remove background", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Remove background", exact: true });
    await expect(dialog.getByRole("radiogroup", { name: "Method" })).toHaveCount(0);
    await expect(dialog.locator("[data-price-line]")).toContainText(/About|No price listed/, { timeout: 20_000 });
    await expect(dialog.getByText("transparent WebM")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Let it rip", exact: true })).toBeEnabled();
  } finally { rmSync(scratch, { recursive: true, force: true }); }
});
