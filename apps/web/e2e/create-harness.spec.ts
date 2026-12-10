import { expect, test, type Page } from "./test";
import { createSection, closeCreateInspector, pickSelect, shotDir, snap } from "./shot";

const dir = shotDir("create-harness");
const ROLES = {
  planner: "replicate:openai/gpt-5.4",
  image: "replicate:bytedance/seedream-4.5",
  imageEdit: "replicate:bytedance/seedream-4.5",
  videoPreview: "replicate:kwaivgi/kling-v4.0",
  videoFinal: "replicate:kwaivgi/kling-v3-omni-video",
  qaVision: "replicate:google/gemini-3-pro",
  describe: "replicate:google/gemini-3-pro",
  depth: "fal:fal-ai/depth-anything-video",
  segment: "fal:fal-ai/sam-3/video",
  stemSplit: "fal:fal-ai/demucs",
  upscale: "replicate:topazlabs/video-upscale",
};

async function seed(page: Page) {
  await page.request.put("/api/settings", {
    data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14, replicateKey: "fake-token", falKey: "fake-token", modelRoles: ROLES },
  });
}

async function type(page: Page, text: string) {
  await page.goto("/generate");
  const box = page.getByRole("textbox", { name: /^prompt$/i });
  await box.fill(text);
}

test("under the prompt is only See what's sent, and Sent shows additions underlined", async ({ page }, info) => {
  await seed(page);
  await type(page, "A fox runs across a snowy field.");
  // What Riff adds is shown in Sent, never as a line under the prompt.
  await expect(page.locator("[data-harness-line]")).toHaveText("See what's sent");
  await createSection(page, "Shot");
  await pickSelect(page, /^shot type$/i, /^wide$/i);
  await expect(page.locator("[data-harness-line]")).toHaveText("See what's sent");
  await expect(page.getByText(/Riff adds/i)).toHaveCount(0);
  await closeCreateInspector(page);
  await page.getByRole("button", { name: /see what's sent/i }).click();
  const dialog = page.locator("[data-sent-panel]");
  await expect(page.getByRole("tab", { name: "Sent" })).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(/section=sent/);
  await expect(dialog.locator("ins")).toContainText("Wide shot.");
  await expect(dialog.locator("[data-diff]")).toContainText("A fox runs across a snowy field.");
  expect(await dialog.locator("ins").evaluate((el) => getComputedStyle(el).textDecorationLine)).toContain("underline");
  await snap(page, dir, info, "sent");
  await createSection(page, "Advanced");
  await page.getByRole("checkbox", { name: /send my words as written/i }).check();
  await page.locator(".kit-inspector").getByRole("tab", { name: "Sent", exact: true }).click();
  await expect(dialog.locator("ins")).toHaveCount(0);
  await expect(page.locator("[data-harness-line]")).toHaveText("See what's sent");
});

test("a take freezes what was added, and as-written sends the words alone", async ({ page }) => {
  await seed(page);
  const group = `group_h_${Date.now()}`;
  const body = { output: "video", groupId: group, prompt: "A fox runs.", durationSec: 4, aspectRatio: "16:9", resolution: "480p", spec: { shotType: "wide" } };
  const shaped = await (await page.request.post("/api/jobs", { data: body })).json() as { id: string; payload?: { prompt: string; compile?: { added?: string[]; profileId: string } } };
  expect(shaped.payload?.prompt).toContain("Wide shot.");
  expect(shaped.payload?.compile).toMatchObject({ added: ["Wide shot."] });
  await page.request.post(`/api/jobs/${shaped.id}`, { data: { action: "cancel" } });
  // A run that has already started is never cancelled, so the job may finish instead: wait for it to end either way.
  await expect.poll(async () => (await (await page.request.get(`/api/jobs/${shaped.id}`)).json()).status, { timeout: 30_000 }).toMatch(/^(cancelled|succeeded|failed)$/);
  const plain = await (await page.request.post("/api/jobs", { data: { ...body, groupId: `${group}b`, sendAsWritten: true } })).json() as { payload?: { prompt: string; compile?: { asWritten: boolean } } };
  expect(plain.payload?.prompt).toBe("A fox runs.");
  expect(plain.payload?.compile?.asWritten).toBe(true);
});

test("Improve asks first with a price, then waits for Accept before it changes the prompt", async ({ page }, info) => {
  await seed(page);
  await type(page, "[improve] A fox runs.");
  await page.getByRole("button", { name: /^improve$/i }).click();
  const confirm = page.getByRole("group", { name: /^improve$/i });
  await expect(confirm.locator("[data-price-line]")).toBeVisible();
  await expect(page.getByRole("textbox", { name: /^prompt$/i })).toHaveValue("[improve] A fox runs.");
  // The confirm and the result are a sheet now: its buttons sit in the sheet's footer, outside the group that holds the words.
  await page.getByRole("dialog", { name: "Improve prompt", exact: true }).getByRole("button", { name: /let it rip/i }).click();
  const done = page.getByRole("group", { name: /improved prompt/i });
  await expect(done.locator("ins").first()).toContainText("Wide shot.", { timeout: 30_000 });
  await expect(page.getByRole("textbox", { name: /^prompt$/i })).toHaveValue("[improve] A fox runs.");
  await snap(page, dir, info, "improve");
  await page.getByRole("dialog", { name: "Improved prompt", exact: true }).getByRole("button", { name: /^accept$/i }).click();
  await expect(page.getByRole("textbox", { name: /^prompt$/i })).toHaveValue(/Wide shot\./);
});

test("a failed take's report sits in the stage, clear of the prompt box, on a short phone screen too", async ({ page }, info) => {
  await seed(page);
  // A phone browser's bars leave less height than the project's viewport: the stage is then shorter than the report.
  const width = page.viewportSize()!.width;
  if (width < 768) await page.setViewportSize({ width, height: 664 });
  const group = `group_fail_${Date.now()}`;
  const started = await page.request.post("/api/jobs", { data: { output: "video", groupId: group, prompt: "A paper boat. [fail]", durationSec: 4, aspectRatio: "16:9", resolution: "480p" } });
  expect(started.ok(), await started.text()).toBe(true);
  const { id } = await started.json() as { id: string };
  await expect.poll(async () => (await (await page.request.get(`/api/jobs/${id}`)).json()).status, { timeout: 60_000 }).toBe("failed");
  await page.addInitScript(g => sessionStorage.setItem("riff.session", g), group);
  await page.goto("/generate");
  // Nothing in the first view is cut off by the prompt box: what is shown sits wholly above it.
  const composerTop = (await page.locator(".create-compose").boundingBox())!.y;
  const clear = async (target: import("@playwright/test").Locator) => {
    await expect(target).toBeVisible();
    const box = (await target.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(composerTop);
    const under = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest(".create-take-stage, .create-compose")?.className ?? "", { x: box.x + box.width / 2, y: box.y + box.height / 2 });
    expect(under).toContain("create-take-stage");
  };
  await clear(page.getByRole("alert").filter({ hasText: "could not make" }));
  const report = page.locator(".failure-report");
  const opener = page.getByRole("button", { name: "Tell us what happened" });
  // A short stage (this phone) folds the report to one button; a tall one (desktop) shows it open.
  if (width < 768) await expect(opener).toBeVisible();
  else await expect(opener).toBeHidden();
  if (width < 768) {
    await expect(report).toBeHidden();
    await clear(opener);
    await snap(page, dir, info, "failed-first-view", false);
    await opener.click();
    await expect(opener).toBeHidden();
  }
  await clear(report);
  await clear(report.getByRole("link", { name: "Report on GitHub" }).or(report.getByRole("button", { name: "Send to Riff" })));
  await report.getByRole("textbox").fill("A boat on a pond.");
  await expect(report.getByRole("textbox")).toHaveValue("A boat on a pond.");
  await snap(page, dir, info, "failed-report");
  // Output settings: Quality first, then the Model list it fills, at every width.
  await page.getByRole("button", { name: /^Output settings/ }).click();
  const dialog = page.getByRole("dialog", { name: "Output settings", exact: true });
  const quality = dialog.getByRole("combobox", { name: "Quality", exact: true });
  const model = dialog.getByRole("combobox", { name: "Model", exact: true });
  await expect(quality).toBeVisible();
  await expect(model).toBeVisible();
  // Quality reads first: above Model on a phone, beside and before it on a wide screen.
  const [q, m] = [(await quality.boundingBox())!, (await model.boundingBox())!];
  expect(Math.abs(q.y - m.y) < 2 ? q.x < m.x : q.y < m.y).toBe(true);
});
