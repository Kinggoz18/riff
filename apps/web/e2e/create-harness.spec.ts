import { expect, test, type Page } from "./test";
import { createSection, closeCreateInspector, pickSelect, shotDir, snap } from "./shot";

const dir = shotDir("create-harness");
const ROLES = {
  planner: "replicate:deepseek-ai/deepseek-v3.1",
  image: "replicate:bytedance/seedream-4.5",
  imageEdit: "replicate:bytedance/seedream-4.5",
  videoPreview: "replicate:kwaivgi/kling-v4.0",
  videoFinal: "replicate:kwaivgi/kling-v3-omni-video",
  qaVision: "replicate:google/gemini-3-flash",
  describe: "replicate:google/gemini-3-flash",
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

test("the line under the prompt says what Riff adds and Sent shows additions underlined", async ({ page }, info) => {
  await seed(page);
  await type(page, "A fox runs across a snowy field.");
  await expect(page.locator("[data-harness-line]")).toContainText("Nothing added to your words.");
  await createSection(page, "Shot");
  await pickSelect(page, /^shot type$/i, /^wide$/i);
  await expect(page.locator("[data-harness-line]")).toContainText(/Riff adds: wide shot/i);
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
  await expect(page.locator("[data-harness-line]")).toContainText("Sent as written.");
});

test("a take freezes what was added, and as-written sends the words alone", async ({ page }) => {
  await seed(page);
  const group = `group_h_${Date.now()}`;
  const body = { output: "video", groupId: group, prompt: "A fox runs.", durationSec: 4, aspectRatio: "16:9", resolution: "480p", spec: { shotType: "wide" } };
  const shaped = await (await page.request.post("/api/jobs", { data: body })).json() as { id: string; payload?: { prompt: string; compile?: { added?: string[]; profileId: string } } };
  expect(shaped.payload?.prompt).toContain("Wide shot.");
  expect(shaped.payload?.compile).toMatchObject({ added: ["Wide shot."] });
  await page.request.post(`/api/jobs/${shaped.id}`, { data: { action: "cancel" } });
  await expect.poll(async () => (await (await page.request.get(`/api/jobs/${shaped.id}`)).json()).status).toBe("cancelled");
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
