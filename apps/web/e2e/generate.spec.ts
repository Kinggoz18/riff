import { readdirSync, readFileSync } from "node:fs";
import { createSection, closeCreateInspector, createLook, createReview, createKind, createOutput, createTakeMenu, confirmCreate } from "./shot";
import { expect, test, type Page } from "./test";
import { openInspector, pickSelect, shotDir, snap } from "./shot";

const MEDIUM_ROLES = {
  planner: "replicate:openai/gpt-5.4",
  image: "replicate:bytedance/seedream-4.5",
  imageEdit: "replicate:bytedance/seedream-4.5",
  videoPreview: "fal:alibaba/wan-3.0/reference-to-video",
  videoFinal: "replicate:kwaivgi/kling-v3-omni-video",
  qaVision: "replicate:google/gemini-3-pro",
  describe: "replicate:google/gemini-3-pro",
  depth: "fal:fal-ai/depth-anything-video",
  segment: "fal:fal-ai/sam-3/video",
  stemSplit: "fal:fal-ai/demucs",
  upscale: "replicate:topazlabs/video-upscale",
};

function backgroundAlpha(color: string) {
  const match = color.match(/\/\s*([.\d]+)\)$/) ?? color.match(/rgba\(.*?,\s*([.\d]+)\)$/);
  return match ? Number(match[1]) : 1;
}

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  "base64",
);

const dir = shotDir("generate");
const cameraDir = shotDir("generate-2");
const stillDir = shotDir("generate-3");
const stepsDir = shotDir("generate-4");


async function onboard(page: Page, keys: { replicateKey?: string; falKey?: string } = { replicateKey: "", falKey: "" }) {
  await page.request.put("/api/settings", {
    data: {
      onboarded: true,
      storage: { kind: "local", localDir: "files" },
      retentionDays: 14,
      budget: { perJobCalls: 8, perProjectCalls: 40, perJobRetries: 3, perProjectRetries: 12 },
      ...keys,
    },
  });
}

async function seedKeys(page: Page) {
  await onboard(page, { replicateKey: "fake-token", falKey: "fake-token" });
  await page.request.put("/api/settings", {
    data: {
      modelRoles: MEDIUM_ROLES,
      qa: { autoReshoot: false, floor: 70, maxReshoots: 2 },
      recast: { autoRetry: false },
    },
  });
}

function nonce(): string {
  return `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
}

test("generate shows the empty state", async ({ page }, info) => {
  await onboard(page); await page.goto("/generate");
  await expect(page.getByRole("heading", { name: /^create$/i })).toHaveClass(/sr-only/);
  await expect(page.getByPlaceholder(/describe the video/i)).toBeVisible();
  await expect(page.getByRole("button", { name: /^let it rip$/i })).toBeDisabled();
  await expect(page.getByText("Describe a shot below. Your takes appear here.", { exact: true })).toBeVisible();
  await expect(page.getByText(/^No takes yet\./)).toBeVisible();
  await expect(page.getByRole("tablist", { name: /^generate steps$/i })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Output settings/ })).toContainText("Video");
  await expect(page.getByText("Starting point", { exact: true })).toHaveCount(0);
  await expect(page.locator(".btn-primary")).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await snap(page, dir, info, "generate-empty");
  for (const name of ["Shot", "Look", "Frames", "Advanced"] as const) { await createSection(page, name); await snap(page, stepsDir, info, name.toLowerCase()); }
  await createSection(page, "Advanced");
  await expect(page.getByRole("checkbox", { name: /^native sound$/i })).not.toBeChecked();
  await createReview(page); await snap(page, stepsDir, info, "review");
});

test("generate asks for a key when none is saved", async ({ page }, info) => {
  await onboard(page);
  await page.goto("/generate");
  await expect(page.getByText("Add a key to generate")).toBeVisible();
  await closeCreateInspector(page);
  await page.getByLabel(/^prompt$/i).fill("a paper boat");
  await expect(page.getByRole("button", { name: /^let it rip$/i })).toBeDisabled();
  await snap(page, dir, info, "generate-needs-key");
});

test("generate submits one job", async ({ page }, info) => {
  test.setTimeout(90_000);
  await seedKeys(page);
  await page.goto("/generate");
  await closeCreateInspector(page);
  await page.getByLabel(/^prompt$/i).fill(`a paper boat on rainwater ${nonce()}`);
  await expect(page.getByRole("button", { name: /^let it rip$/i })).toBeEnabled();
  await closeCreateInspector(page);
  await page.getByRole("button", { name: /^let it rip$/i }).click();
  await expect(page.getByText(/^working/i).first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(/Making your draft/)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("Ready")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(/Making your draft/)).toHaveCount(0);
  await expect(page.locator(".create-take-stage video")).toBeVisible();
  await createTakeMenu(page);
  const download = page.getByRole("link", { name: /^download$/i });
  await expect(download).toBeVisible();
  const href = await download.getAttribute("href");
  expect(href).toBeTruthy();
  const res = await page.request.get(href!);
  expect(res.ok()).toBeTruthy();
  expect((await res.body()).byteLength).toBeGreaterThan(0);
  await snap(page, dir, info, "generate-done");
});

test("repeating a finished prompt offers the take back before it spends", async ({ page }) => {
  test.setTimeout(120_000);
  await seedKeys(page);
  await page.goto("/generate");
  await closeCreateInspector(page);
  await page.getByLabel(/^prompt$/i).fill(`same again ${nonce()}`);
  const rip = page.getByRole("button", { name: /^let it rip$/i });
  await rip.click();
  await expect(page.getByText("Ready")).toBeVisible({ timeout: 60_000 });
  // Every draft is checked after it is made; the button comes back once that check is done.
  await expect(rip).toBeEnabled({ timeout: 60_000 });
  await rip.click();
  await expect(page.getByText(/Same inputs as take 1\. Reuse it or make a new take\./)).toBeVisible();
  await page.getByRole("button", { name: /^reuse it$/i }).click();
  await expect(page.getByText(/Same inputs as/)).toHaveCount(0);
  await expect(page.locator("[data-take]")).toHaveCount(1);
  await rip.click();
  await page.getByRole("button", { name: /^let it rip · make a new take$/i }).click();
  await expect(page.locator("[data-take]")).toHaveCount(2, { timeout: 15_000 });
});

test("a picture with the cast attached is made at High on Fal, where the model has a words-only half", async ({ page }) => {
  test.setTimeout(120_000);
  await page.request.put("/api/settings", { data: { replicateKey: "fake-token", falKey: "fake-token", modelRoles: { ...MEDIUM_ROLES, image: "fal:openai/gpt-image-2", imageEdit: "fal:openai/gpt-image-2/edit" } } });
  const { project } = await (await page.request.get("/api/planner")).json() as { project: { id: string } };
  const memoryUrl = `/api/projects/${project.id}/memory`;
  const read = async () => (await (await page.request.get(memoryUrl)).json() as { memory: { revision: number } }).memory.revision;
  const picture = { name: "juno.webp", mimeType: "image/webp", buffer: readFileSync("apps/web/public/styles/clay.webp") };
  const { assetId } = await (await page.request.post("/api/uploads", { multipart: { file: picture } })).json() as { assetId: string };
  const cast = [{ id: "cast_juno", name: "Juno", kind: "person", pin: "named", references: [{ source: { type: "asset", id: assetId }, role: "identity", strength: 1 }] }];
  expect((await page.request.put(memoryUrl, { data: { revision: await read(), rules: [], cast } })).ok()).toBe(true);
  try {
    await page.goto("/generate?output=still");
    await closeCreateInspector(page);
    await page.getByLabel(/^prompt$/i).fill(`Juno stands behind the worn wooden table ${nonce()}`);
    const rip = page.getByRole("button", { name: /^let it rip$/i });
    const asked = page.waitForResponse(response => new URL(response.url()).pathname === "/api/jobs" && response.request().method() === "POST");
    await rip.click();
    const job = await (await asked).json() as { id: string; message?: string; payload?: { references?: unknown[] } };
    expect(job.message).toBeUndefined();
    expect(job.payload?.references).toHaveLength(1);
    await expect(page.locator(`[data-take="${job.id}"]`)).toHaveAttribute("data-take-status", "Ready", { timeout: 60_000 });
  } finally {
    await page.request.put(memoryUrl, { data: { revision: await read(), rules: [], cast: [] } });
    await seedKeys(page);
  }
});

test("changing Quality keeps the shape, and going back to the default leaves nothing to fix", async ({ page }) => {
  await page.request.put("/api/settings", { data: { replicateKey: "fake-token", falKey: "fake-token", modelRoles: { ...MEDIUM_ROLES, image: "fal:google/nano-banana-2.1/edit", imageEdit: "fal:google/nano-banana-2.1/edit" } } });
  try {
    await page.goto("/generate?output=still");
    await closeCreateInspector(page);
    await page.getByLabel(/^prompt$/i).fill(`a jar on a table ${nonce()}`);
    const rip = page.getByRole("button", { name: /^let it rip$/i });
    const sheet = await createOutput(page);
    const tall = sheet.locator(".aspect-tile", { hasText: "9:16" });
    await tall.click();
    for (const level of [/^high/i, /^low/i, /^medium/i]) {
      await pickSelect(page, /^quality$/i, level);
      await expect(tall).toHaveAttribute("aria-checked", "true");
      await expect(sheet.getByRole("alert")).toHaveCount(0);
    }
    await sheet.getByRole("button", { name: "Done", exact: true }).click();
    await expect(page.locator(".create-notice")).toHaveCount(0);
    await expect(rip).toBeEnabled({ timeout: 20_000 });
  } finally { await seedKeys(page); }
});

test("repeating a finished picture's prompt offers it back before it spends", async ({ page }, info) => {
  test.setTimeout(120_000);
  await seedKeys(page);
  await page.goto("/generate?output=still");
  await closeCreateInspector(page);
  await page.getByLabel(/^prompt$/i).fill(`same picture ${nonce()}`);
  const rip = page.getByRole("button", { name: /^let it rip$/i });
  await rip.click();
  await expect(page.getByText("Ready")).toBeVisible({ timeout: 60_000 });
  await expect(rip).toBeEnabled({ timeout: 60_000 });
  await rip.click();
  await expect(page.getByText(/Same inputs as take 1\. Reuse it or make a new take\./)).toBeVisible();
  await snap(page, dir, info, "same-picture");
  await page.getByRole("button", { name: /^reuse it$/i }).click();
  await expect(page.getByText(/Same inputs as/)).toHaveCount(0);
  await expect(page.locator("[data-take]")).toHaveCount(1);
  await rip.click();
  await page.getByRole("button", { name: /^let it rip · make a new take$/i }).click();
  await expect(page.locator("[data-take]")).toHaveCount(2, { timeout: 15_000 });
});

test("Quality and Model change this job only", async ({ page }) => {
  test.setTimeout(120_000);
  await seedKeys(page);
  await page.goto("/generate");
  await closeCreateInspector(page);
  await page.getByLabel(/^prompt$/i).fill(`pick a model ${nonce()}`);
  await createOutput(page);
  await pickSelect(page, /^quality$/i, /^high$/i);
  await expect(page.getByRole("combobox", { name: /^model$/i })).toContainText(/seedance/i);
  await closeCreateInspector(page);
  const outputDialog = page.getByRole("dialog", { name: "Output settings", exact: true }); if (await outputDialog.isVisible()) await outputDialog.getByRole("button", { name: "Done", exact: true }).click();
  // The button says which model was chosen, and "Auto" again once none is.
  await expect(page.getByRole("button", { name: /^Output settings/ })).toContainText(/Seedance 2\.0 Fast/i);
  await closeCreateInspector(page);
  const [request] = await Promise.all([
    page.waitForRequest(req => req.url().endsWith("/api/jobs") && req.method() === "POST"),
    page.getByRole("button", { name: /^let it rip$/i }).click(),
  ]);
  expect(request.postDataJSON()).toMatchObject({ modelOverride: { provider: "fal", id: "bytedance/seedance-2.0/fast/reference-to-video" } });
  await expect(page.getByText("Ready")).toBeVisible({ timeout: 60_000 });
  const settings = await (await page.request.get("/api/settings")).json();
  expect(settings.modelRoles.videoPreview).toBe(MEDIUM_ROLES.videoPreview);
  // Back to the default clears the override for the next job: Quality back to the tier of the Settings model, whose Model
  // list offers the Settings default.
  await createOutput(page);
  await pickSelect(page, /^quality$/i, /^medium$/i);
  await pickSelect(page, /^model$/i, /^settings default$/i);
  await expect(page.getByRole("combobox", { name: /^model$/i })).toContainText(/settings default/i);
  await page.getByRole("dialog", { name: "Output settings", exact: true }).getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByRole("button", { name: /^Output settings/ })).toContainText("Auto");
});

test("a Look adds lens, light and texture words and is sent with the job", async ({ page }) => {
  test.setTimeout(120_000);
  await seedKeys(page);
  await page.goto("/generate?section=motion");
  await closeCreateInspector(page);
  await page.getByLabel(/^prompt$/i).fill(`look block ${nonce()}`);
  await createLook(page);
  await pickSelect(page, /^look preset$/i, /^natural film$/i);
  await expect(page.getByText(/35mm lens, available light/)).toBeVisible();
  await closeCreateInspector(page);
  const [request] = await Promise.all([
    page.waitForRequest(req => req.url().endsWith("/api/jobs") && req.method() === "POST"),
    page.getByRole("button", { name: /^let it rip$/i }).click(),
  ]);
  expect(request.postDataJSON()).toMatchObject({ lookPresetId: "natural-film" });
  await expect(page.getByText("Ready")).toBeVisible({ timeout: 60_000 });
});

test("Make two and pick the better sends pickBest and shows which still was picked", async ({ page }) => {
  test.setTimeout(120_000);
  await seedKeys(page);
  await page.goto("/generate?output=still&section=look");
  await closeCreateInspector(page);
  await page.getByLabel(/^prompt$/i).fill(`two stills ${nonce()}`);
  await createSection(page, "Advanced");
  await page.getByLabel(/make two and pick the better/i).check();
  await closeCreateInspector(page);
  const [request] = await Promise.all([
    page.waitForRequest(req => req.url().endsWith("/api/jobs") && req.method() === "POST"),
    page.getByRole("button", { name: /^let it rip$/i }).click(),
  ]);
  expect(request.postDataJSON()).toMatchObject({ output: "still", pickBest: true });
  await createReview(page);
  await expect(page.locator("[data-pick-line]")).toContainText(/picked still 1 of 2/i, { timeout: 60_000 });
});

test("generate double click enqueues one job", async ({ page }) => {
  test.setTimeout(90_000);
  await seedKeys(page);
  await page.goto("/generate");
  await closeCreateInspector(page);
  await page.getByLabel(/^prompt$/i).fill(`one card only ${nonce()}`);
  const btn = page.getByRole("button", { name: /^let it rip$/i });
  await btn.click();
  await btn.click({ force: true });
  await expect(page.locator("[data-take]")).toHaveCount(1, { timeout: 15_000 });
  await expect(page.getByText("Ready")).toBeVisible({ timeout: 60_000 });
});

test("inspector shows two digit scores", async ({ page }, info) => {
  test.setTimeout(120_000);
  await seedKeys(page);
  const up = await page.request.post("/api/uploads", {
    multipart: { file: { name: "hero.png", mimeType: "image/png", buffer: PNG } },
  });
  const uploaded = (await up.json()) as { assetId?: string };
  expect(uploaded.assetId).toBeTruthy();
  const scoreName = `Score ${nonce()}`;
  await page.request.post("/api/library/references", {
    data: { name: scoreName, kind: "character", notes: "", assetIds: [uploaded.assetId] },
  });
  await page.goto("/generate");
  await createSection(page, "Cast & references"); await createSection(page, "Frames"); await createLook(page);
  await page.getByRole("button", { name: /^references$/i }).click();
  const dialog = page.getByRole("dialog", { name: /^references$/i });
  await dialog.getByRole("button", { name: `${scoreName} Character` }).click();
  await dialog.getByRole("button", { name: /^use 1$/i }).click();
  await closeCreateInspector(page);
  await closeCreateInspector(page);
  await page.getByLabel(/^prompt$/i).fill(`score me ${nonce()}`);
  await closeCreateInspector(page);
  await page.getByRole("button", { name: /^let it rip$/i }).click();
  await expect(page.getByText("Ready")).toBeVisible({ timeout: 60_000 });
  await createReview(page);
  await expect(page.getByRole("heading", { name: /^qa$/i })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("Identity 86")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("Style 70")).toBeVisible();
  await expect(page.getByText("Motion 80")).toBeVisible();
  await expect(page.getByRole("region", { name: /^qa$/i }).getByText(/price unavailable/i)).toHaveCount(0);
  await snap(page, shotDir("generate-5"), info, "qa-scores");
});

test("no qa block without references", async ({ page }) => {
  test.setTimeout(90_000);
  await seedKeys(page);
  await page.goto("/generate");
  await closeCreateInspector(page);
  await page.getByLabel(/^prompt$/i).fill(`no refs ${nonce()}`);
  await closeCreateInspector(page);
  await page.getByRole("button", { name: /^let it rip$/i }).click();
  await expect(page.getByText("Ready")).toBeVisible({ timeout: 60_000 });
  await createReview(page);
  await expect(page.getByText(/^Identity \d/)).toHaveCount(0);
});

test("failing score asks instead of reshooting by default", async ({ page }) => {
  test.setTimeout(120_000);
  await seedKeys(page);
  const up = await page.request.post("/api/uploads", {
    multipart: { file: { name: "hero.png", mimeType: "image/png", buffer: PNG } },
  });
  const uploaded = (await up.json()) as { assetId?: string };
  expect(uploaded.assetId).toBeTruthy();
  const heldName = `Held ${nonce()}`;
  await page.request.post("/api/library/references", {
    data: { name: heldName, kind: "character", notes: "", assetIds: [uploaded.assetId] },
  });
  await page.goto("/generate");
  await createSection(page, "Cast & references"); await createSection(page, "Frames"); await createLook(page);
  await page.getByRole("button", { name: /^references$/i }).click();
  const dialog = page.getByRole("dialog", { name: /^references$/i });
  await dialog.getByRole("button", { name: `${heldName} Character` }).click();
  await dialog.getByRole("button", { name: /^use 1$/i }).click();
  await closeCreateInspector(page);
  await closeCreateInspector(page);
  await page.getByLabel(/^prompt$/i).fill(`held takes ${nonce()} [qa-fail]`);
  await closeCreateInspector(page);
  await page.getByRole("button", { name: /^let it rip$/i }).click();
  await createReview(page);
  await expect(page.getByText("Identity 69, under 70.")).toBeVisible({ timeout: 90_000 });
  await expect(page.getByRole("button", { name: /^reshoot$/i }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /^keep this take$/i })).toBeVisible();
  await expect(page.getByRole("button", { name: /make it hd/i })).toHaveCount(0);
  await expect(page.getByText(/Reshooting/)).toHaveCount(0);
});

test("r reshoots a passing shot", async ({ page }) => {
  test.setTimeout(90_000);
  await seedKeys(page);
  await page.goto("/generate");
  await closeCreateInspector(page);
  await page.getByLabel(/^prompt$/i).fill(`passing take ${nonce()}`);
  await closeCreateInspector(page);
  await page.getByRole("button", { name: /^let it rip$/i }).click();
  await expect(page.getByText("Ready")).toBeVisible({ timeout: 60_000 });
  await createReview(page);
  await expect(page.locator(".kit-inspector").getByRole("tab", { name: "Review", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("button", { name: /^reshoot$/i }).first()).toBeVisible();
  await closeCreateInspector(page);
  await page.locator("main").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("r");
  await confirmCreate(page);
  await expect(page.locator("[data-take]")).toHaveCount(2, { timeout: 15_000 });
});

test("generate shows a failure message", async ({ page }) => {
  test.setTimeout(40_000);
  await seedKeys(page);
  await page.goto("/generate");
  await closeCreateInspector(page);
  await page.getByLabel(/^prompt$/i).fill(`a clip ${nonce()} [fail]`);
  await closeCreateInspector(page);
  await page.getByRole("button", { name: /^let it rip$/i }).click();
  await expect(page.getByText("The model could not make this clip.")).toBeVisible({ timeout: 20_000 });
  await createReview(page);
  await expect(page.getByRole("button", { name: /^reshoot$/i })).toBeVisible();
});

test("a cancel on a running take leaves it to finish: it is already being paid for", async ({ page }) => {
  test.setTimeout(90_000);
  await seedKeys(page);
  await page.goto("/generate");
  await closeCreateInspector(page);
  await page.getByLabel(/^prompt$/i).fill(`hold ${nonce()} [slow]`);
  await closeCreateInspector(page);
  await page.getByRole("button", { name: /^let it rip$/i }).click();
  await expect(page.locator("[data-take]")).toHaveCount(1, { timeout: 15_000 });
  const groupId = await page.evaluate(() => sessionStorage.getItem("riff.session"));
  const job = async () => ((await (await page.request.get(`/api/jobs?groupId=${groupId}&limit=20`)).json()) as { items: Array<{ id: string; status: string }> }).items[0]!;
  await expect.poll(async () => (await job()).status, { timeout: 20_000 }).toBe("running");
  const asked = await page.request.post(`/api/jobs/${(await job()).id}`);
  expect(asked.ok()).toBe(true);
  // Only work that has not started is cancelled; this one finishes and its card stays.
  expect((await job()).status).not.toBe("cancelled");
  await expect(page.locator("[data-take]")).toHaveCount(1);
  await expect.poll(async () => (await job()).status, { timeout: 60_000 }).toBe("succeeded");
  await expect(page.getByText(/^No takes yet\./)).toHaveCount(0);
});

test("generate make it hd shows a PriceLine", async ({ page }) => {
  test.setTimeout(120_000);
  await seedKeys(page);
  await page.goto("/generate");
  await closeCreateInspector(page);
  await page.getByLabel(/^prompt$/i).fill(`draft then hd ${nonce()}`);
  await closeCreateInspector(page);
  await page.getByRole("button", { name: /^let it rip$/i }).click();
  await expect(page.getByText("Ready")).toBeVisible({ timeout: 60_000 });
  await createReview(page);
  await page.getByRole("button", { name: "Use this take", exact: true }).click();
  const hd = page.getByRole("button", { name: /make it hd/i });
  await expect(hd).toBeVisible();
  await hd.click();
  await expect(page.getByRole("dialog", { name: "Confirm generation" }).locator("[data-price-line]")).toBeVisible();
  await expect(page.getByText(/price unavailable/i)).toHaveCount(0);
  await confirmCreate(page);
  await expect(page.locator("[data-take]")).toHaveCount(2);
  await expect(page.getByRole("button", { name: /, Ready$/ })).toHaveCount(2, { timeout: 60_000 });
});

test("Make it HD offers Finish this take and Re-render in HD, each with its own price", async ({ page }) => {
  test.setTimeout(150_000);
  await seedKeys(page);
  await page.goto("/generate");
  await closeCreateInspector(page);
  await page.getByLabel(/^prompt$/i).fill(`finish this take ${nonce()}`);
  await closeCreateInspector(page);
  await page.getByRole("button", { name: /^let it rip$/i }).click();
  await expect(page.getByText("Ready")).toBeVisible({ timeout: 60_000 });
  await createReview(page);
  await page.getByRole("button", { name: "Use this take", exact: true }).click();
  await page.getByRole("button", { name: /make it hd/i }).click();
  const group = page.getByRole("radiogroup", { name: /how to make it hd/i });
  await expect(group.getByRole("radio")).toHaveCount(2);
  // The fake draft is 480p, so a re-render is the default.
  await expect(group.getByRole("radio", { name: /re-render in hd/i })).toHaveAttribute("aria-checked", "true");
  const hdPrice = group.locator("xpath=..").locator("[data-price-line]");
  await expect(hdPrice).toBeVisible();
  await group.getByRole("radio", { name: /finish this take/i }).click();
  await expect(group.getByRole("radio", { name: /finish this take/i })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByText(/enlarge this exact draft/i)).toBeVisible();
  // The fake catalog lists no HD rate, so both modes read "No price listed" here; the lines themselves are unit-tested.
  await expect(hdPrice).toBeVisible();
  await confirmCreate(page);
  await expect(page.locator("[data-take]")).toHaveCount(2);
  await expect(page.getByRole("button", { name: /, Ready$/ })).toHaveCount(2, { timeout: 90_000 });
});

test("generate cap hit stops and asks", async ({ page }) => {
  test.setTimeout(40_000);
  await seedKeys(page);
  await page.request.put("/api/settings", {
    data: { budget: { perJobCalls: 0, perProjectCalls: 40, perJobRetries: 3, perProjectRetries: 12 } },
  });
  await page.goto("/generate");
  await closeCreateInspector(page);
  await page.getByLabel(/^prompt$/i).fill(`over the cap ${nonce()}`);
  await closeCreateInspector(page);
  await page.getByRole("button", { name: /^let it rip$/i }).click();
  await expect(page.getByText(/call cap/i)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/Raise the cap in Settings/i)).toBeVisible();
});

test("camera chip selects and clears", async ({ page }, info) => {
  await onboard(page); await page.goto("/generate");
  await closeCreateInspector(page);
  await page.getByLabel("Prompt", { exact: true }).fill("boat");
  await createSection(page, "Advanced"); await expect(page.locator("[data-prompt-count]")).toHaveText(/^4\/\d+$/);
  await createSection(page, "Shot");
  await pickSelect(page, /^camera$/i, /^push in$/i); await expect(page.getByRole("combobox", { name: "Camera", exact: true })).toContainText("Push in");
  await pickSelect(page, /^camera$/i, /^orbit left$/i); await expect(page.getByRole("combobox", { name: "Camera", exact: true })).toContainText("Orbit left");
  await pickSelect(page, /^camera$/i, /^no camera move$/i); await expect(page.getByRole("combobox", { name: "Camera", exact: true })).toContainText("No camera move");
  await pickSelect(page, /^camera$/i, /^push in$/i); await createSection(page, "Advanced");
  await expect(page.locator("[data-prompt-count]")).toHaveText(/^18\/\d+$/); await snap(page, cameraDir, info, "generate-camera");
});

test("selected chip is not a solid fill", async ({ page }) => {
  await onboard(page); await page.goto("/generate"); await createSection(page, "Shot");
  await pickSelect(page, /^camera$/i, /^push in$/i);
  const control = page.getByRole("combobox", { name: "Camera", exact: true });
  expect(await control.evaluate(el => getComputedStyle(el).backgroundColor)).not.toBe("rgb(255, 63, 164)");
});

test("still output hides the drop zone", async ({ page }, info) => {
  await onboard(page);
  await page.goto("/generate");
  await createSection(page, "Cast & references"); await createSection(page, "Frames"); await createLook(page);
  await page.getByLabel("Use a start frame", { exact: true }).check();
  const start = page.getByRole("button", { name: "Start frame", exact: true });
  await expect(start).toBeVisible();
  await closeCreateInspector(page);
  await createKind(page, "still");
  await createSection(page, "Cast & references"); await createSection(page, "Frames"); await createLook(page);
  await expect(start).toHaveCount(0);
  await expect(page.locator(".btn-primary")).toHaveCount(1);
  await snap(page, stillDir, info, "generate-still");
});

test("still output hides camera and match this motion", async ({ page }, info) => {
  const leftoversDir = shotDir("generate-6");
  await onboard(page);
  await page.goto("/generate");
  await createSection(page, "Frames"); await createSection(page, "Advanced"); await createSection(page, "Shot");
  await expect(page.getByRole("combobox", { name: /^camera$/i })).toBeVisible();
  await expect(page.getByText("Match this motion")).toBeVisible();
  await expect(page.getByRole("combobox", { name: /^camera$/i })).toBeVisible();
  await closeCreateInspector(page);
  await createKind(page, "still");
  await expect(page.getByRole("tab", { name: /^motion$/i })).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: /^camera$/i })).toHaveCount(0);
  await expect(page.getByText("Match this motion")).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: /^camera$/i })).toHaveCount(0);
  await snap(page, leftoversDir, info, "generate-still-no-camera");
  await closeCreateInspector(page);
  await createKind(page, "video");
  await createSection(page, "Frames"); await createSection(page, "Advanced"); await createSection(page, "Shot");
  await expect(page.getByRole("combobox", { name: /^camera$/i })).toBeVisible();
  await expect(page.getByText("Match this motion")).toBeVisible();
  await expect(page.getByRole("combobox", { name: /^camera$/i })).toBeVisible();
});

test("character sheet requests four when the fixture max allows it", async ({ page }) => {
  test.setTimeout(90_000);
  await seedKeys(page);
  await page.goto("/generate");
  await createKind(page, "still");
  await createSection(page, "Cast & references"); await createSection(page, "Frames"); await createLook(page);
  await createSection(page, "Shot");
  await pickSelect(page, /^image task$/i, /^character sheet$/i);
  await expect(page.getByText("Four stills, one run.")).toBeVisible();
  await closeCreateInspector(page);
  await closeCreateInspector(page);
  await page.getByLabel(/^prompt$/i).fill(`sheet ${nonce()}`);
  await closeCreateInspector(page);
  const [res] = await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/jobs") && r.request().method() === "POST"),
    page.getByRole("button", { name: /^let it rip$/i }).click(),
  ]);
  const job = (await res.json()) as { kind?: string; payload?: { n?: number; useAs?: string } };
  expect(job.kind).toBe("image");
  expect(job.payload?.useAs).toBe("sheet");
  expect(job.payload?.n).toBe(4);
  await expect(page.getByText(/^working/i).first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("Ready")).toBeVisible({ timeout: 60_000 });
});

test("video mode still shows the reference primary", async ({ page }) => {
  await onboard(page);
  await page.goto("/generate");
  await expect(page.getByRole("button", { name: /^Output settings/ })).toContainText("Video");
  await createSection(page, "Cast & references"); await createSection(page, "Frames"); await createLook(page);
  await expect(page.getByRole("button", { name: /^references$/i })).toBeVisible();
  const refsBox = await page.getByRole("button", { name: /^references$/i }).boundingBox();
  expect(refsBox).toBeTruthy();
  expect(refsBox!.width).toBeGreaterThan(40);
  await expect(page.locator(".btn-primary")).toHaveCount(1);
});

test("generate keeps the step in the url", async ({ page }) => {
  await onboard(page);
  await page.goto("/generate?section=look");
  // Panes start closed; the deep link still chooses the tab the inspector opens on.
  await openInspector(page);
  await expect(page.locator(".kit-inspector").getByRole("tab", { name: "Settings", exact: true })).toHaveAttribute("aria-selected", "true");
  await createSection(page, "Cast & references");
  await expect(page.getByRole("button", { name: /^references$/i })).toBeVisible();
  await expect(page.getByLabel(/^prompt$/i)).toHaveCount(1);
  await createReview(page);
  await expect(page).toHaveURL(/section=review/);
});

test("generate still deep link skips motion controls", async ({ page }) => {
  await onboard(page);
  await page.goto("/generate?output=still&section=motion");
  await expect(page.getByRole("button", { name: /^Output settings/ })).toContainText("Image");
  await expect(page).toHaveURL(/section=look/);
  await expect(page.getByRole("tab", { name: /^motion$/i })).toHaveCount(0);
  await openInspector(page);
  await expect(page.locator(".kit-inspector").getByRole("tab", { name: "Settings", exact: true })).toHaveAttribute("aria-selected", "true");
  await createSection(page, "Cast & references");
  await expect(page.getByRole("combobox", { name: /^camera$/i })).toHaveCount(0);
});

test("motion guide is hidden until a source clip is attached", async ({ page }) => {
  await onboard(page);
  await page.goto("/generate?section=motion");
  await expect(page.getByRole("combobox", { name: /^motion guide$/i })).toHaveCount(0);
});

const styleDir = shotDir("generate-7");
const previewDir = shotDir("generate-8");

test("Look optionally selects a pack", async ({ page }, info) => {
  await onboard(page);
  await page.goto("/generate");
  await createSection(page, "Cast & references"); await createSection(page, "Frames"); await createLook(page);
  const cel = page.getByRole("button", { name: /^cel$/i });
  const watercolor = page.getByRole("button", { name: /^watercolor$/i });
  await expect(cel).toHaveAttribute("aria-pressed", "false");
  await expect(watercolor).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("button", { name: /^painterly$/i })).toBeVisible();
  // One tile for every cover the app ships.
  await expect(page.getByRole("group", { name: /^style$/i }).locator("img")).toHaveCount(readdirSync("apps/web/public/styles").filter((file) => file.endsWith(".webp")).length);
  await expect(cel.locator("img")).toHaveAttribute("src", "/styles/cel.webp");
  await expect(page.getByText("printed comic, bold ink shapes, flat color")).toBeVisible();
  await cel.click();
  await expect(cel).toHaveAttribute("aria-pressed", "true");
  await expect(watercolor).toHaveAttribute("aria-pressed", "false");
  await cel.click();
  await expect(cel).toHaveAttribute("aria-pressed", "false");
  await snap(page, styleDir, info, "generate-style-packs");
});

test("style chip uses the quiet selected style", async ({ page }, info) => {
  await onboard(page);
  await page.goto("/generate?mode=style&section=look");
  await createLook(page);
  const cel = page.getByRole("button", { name: /^cel$/i });
  await expect(cel).toHaveAttribute("aria-pressed", "false");
  await cel.click();
  const bg = await page.locator(".pack-tile-on").evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(backgroundAlpha(bg), bg).toBeLessThan(0.2);
  await snap(page, styleDir, info, "generate-style-selected");
});

test("style mode is a deep link", async ({ page }) => {
  await onboard(page);
  await page.goto("/generate?mode=style");
  await expect(page.getByText("Starting point", { exact: true })).toHaveCount(0);
  await createSection(page, "Cast & references"); await createSection(page, "Frames"); await createLook(page);
  await expect(page.getByRole("button", { name: /^cel$/i })).toBeVisible();
  await expect(page.getByRole("button", { name: /^clay$/i })).toBeVisible();
});

test("make previews on a pack shows Making the pack", async ({ page }, info) => {
  test.setTimeout(90_000);
  await seedKeys(page);
  const listed = await page.request.get("/api/library/references");
  const data = (await listed.json()) as { items?: Array<{ id: string; kind?: string }> };
  for (const row of data.items ?? []) {
    if (row.kind === "style") await page.request.delete(`/api/library/references/${row.id}`);
  }
  await page.goto("/generate?mode=style&section=look");
  await createLook(page);
  const tile = page.locator(".pack-tile").filter({ has: page.getByRole("button", { name: /^cel$/i }) });
  const make = tile.getByRole("button", { name: /^make previews$/i });
  await make.scrollIntoViewIfNeeded();
  await make.click();
  await confirmCreate(page);
  await expect(tile.getByText("Making the pack…")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(/^working/i).first()).toBeVisible({ timeout: 15_000 });
  await snap(page, previewDir, info, "generate-style-previews");
  await expect(page.getByText("Ready")).toBeVisible({ timeout: 60_000 });
  await createSection(page, "Cast & references"); await createSection(page, "Frames"); await createLook(page);
  await expect(tile.getByRole("button", { name: /^make previews$/i })).toHaveCount(0, { timeout: 15_000 });
});

test("native sound stays off until checked", async ({ page }) => {
  test.setTimeout(90_000);
  await seedKeys(page);
  await page.goto("/generate");
  await createSection(page, "Frames"); await createSection(page, "Advanced"); await createSection(page, "Shot");
  const sound = page.getByRole("checkbox", { name: /^native sound$/i });
  await expect(sound).not.toBeChecked();
  await sound.check();
  await closeCreateInspector(page);
  await closeCreateInspector(page);
  await page.getByLabel(/^prompt$/i).fill(`native sound on ${nonce()}`);
  await closeCreateInspector(page);
  const [res] = await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/jobs") && r.request().method() === "POST"),
    page.getByRole("button", { name: /^let it rip$/i }).click(),
  ]);
  const job = (await res.json()) as { payload?: { generateAudio?: boolean } };
  expect(job.payload?.generateAudio).toBe(true);
});

test("generate keeps the draft after reload", async ({ page }) => {
  await seedKeys(page);
  await page.goto("/generate");
  await closeCreateInspector(page);
  await page.getByPlaceholder(/describe the video/i).fill("a paper boat in rain");
  await expect(page.getByRole("button", { name: /^let it rip$/i })).toBeEnabled();
  await expect
    .poll(async () => page.evaluate(() => sessionStorage.getItem("riff.generate.form")))
    .toContain("a paper boat in rain");
  await page.reload();
  await expect(page.getByPlaceholder(/describe the video/i)).toHaveValue("a paper boat in rain");
});

test("style pack phrase rides on the prompt", async ({ page }) => {
  test.setTimeout(90_000);
  await seedKeys(page);
  await page.goto("/generate");
  await createSection(page, "Cast & references"); await createSection(page, "Frames"); await createLook(page);
  await page.getByRole("button", { name: /^cel$/i }).click();
  await closeCreateInspector(page);
  await closeCreateInspector(page);
  await page.getByLabel(/^prompt$/i).fill(`a paper boat ${nonce()}`);
  await closeCreateInspector(page);
  const [res] = await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/jobs") && r.request().method() === "POST"),
    page.getByRole("button", { name: /^let it rip$/i }).click(),
  ]);
  const job = (await res.json()) as { payload?: { prompt?: string; mode?: string; stylePresetId?: string } };
  expect(job.payload?.mode).toBe("text");
  expect(job.payload?.stylePresetId).toBe("cel");
  expect(job.payload?.prompt).toContain("clean ink lines, flat color, cel look");
});

test("Generate/Recast result adds to existing edit", async ({ page }) => {
  test.setTimeout(180_000);
  await seedKeys(page);
  await page.request.post("/api/planner", { data: { action: "reset" } });
  await page.goto("/generate");
  await closeCreateInspector(page);
  await page.getByLabel(/^prompt$/i).fill(`add to edit ${nonce()}`);
  await closeCreateInspector(page);
  await page.getByRole("button", { name: /^let it rip$/i }).click();
  await expect(page.getByText("Ready")).toBeVisible({ timeout: 60_000 });
  await createTakeMenu(page);
  await page.getByRole("button", { name: /^add to edit$/i }).click();

  await expect(page).toHaveURL(/\/editor\?project=.+&shot=.+/);
  await expect(page.locator(".timeline-block")).toHaveCount(1, { timeout: 30_000 });
});


test("guided still navigation keeps the prompt and skips motion", async ({ page }) => {
  await onboard(page); await page.goto("/generate?output=still");
  await closeCreateInspector(page);
  await page.getByLabel("Prompt", { exact: true }).fill("A red paper boat");
  await createSection(page, "Look"); await createReview(page); await createSection(page, "Shot"); await closeCreateInspector(page);
  await expect(page.getByLabel("Prompt", { exact: true })).toHaveValue("A red paper boat");
  await expect(page.getByText("Starting point", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Motion", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Back", exact: true })).toHaveCount(0);
});

test("a take's picture that did not arrive shows an icon, and is asked for again", async ({ page }) => {
  test.setTimeout(120_000);
  await seedKeys(page);
  let dropped = 0;
  await page.route(/\/api\/media\/.*poster=1/, (route) => {
    if (route.request().method() === "GET" && dropped < 2) { dropped += 1; return route.abort("connectionreset"); }
    return route.continue();
  });
  await page.goto("/generate?output=still");
  await closeCreateInspector(page);
  await page.getByLabel(/^prompt$/i).fill(`a lantern on a pier ${nonce()}`);
  await page.getByRole("button", { name: /^let it rip$/i }).click();
  const picture = page.locator("[data-take] img").first();
  await expect(picture).toHaveAttribute("data-not-here", "", { timeout: 60_000 });
  expect(await picture.evaluate((img: HTMLImageElement) => img.src.startsWith("data:image/svg") && img.naturalWidth > 0)).toBe(true);
  await expect(picture).not.toHaveAttribute("data-not-here", "", { timeout: 30_000 });
  await expect(picture).toHaveAttribute("src", /\/api\/media\//);
  expect(dropped).toBe(2);
});
