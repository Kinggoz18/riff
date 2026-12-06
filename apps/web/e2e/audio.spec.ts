import { expect, test } from "./test";

/** One second of 8 kHz mono 8-bit PCM: a quiet square tone. */
function wav(seconds = 1): Buffer {
  const rate = 8000, samples = rate * seconds, data = Buffer.alloc(samples);
  for (let i = 0; i < samples; i++) data[i] = Math.floor(i / 16) % 2 ? 150 : 106;
  const head = Buffer.alloc(44);
  head.write("RIFF", 0); head.writeUInt32LE(36 + samples, 4); head.write("WAVEfmt ", 8); head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate, 28);
  head.writeUInt16LE(1, 32); head.writeUInt16LE(8, 34); head.write("data", 36); head.writeUInt32LE(samples, 40);
  return Buffer.concat([head, data]);
}

test.beforeEach(async ({ page }) => {
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 } });
  const listed = (await (await page.request.get("/api/library/audio")).json()) as { items: Array<{ id: string }> };
  for (const row of listed.items) await page.request.delete(`/api/library/audio/${row.id}`);
});

test("sounds can be added, played, renamed, downloaded and deleted", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto("/library/audio");
  await expect(page.getByRole("tab", { name: /^audio$/i, selected: true }).or(page.getByRole("button", { name: "Asset type: Audio", exact: true }))).toBeVisible();
  await expect(page.getByText("No sounds yet.")).toBeVisible();
  await page.locator('input[type="file"]').setInputFiles({ name: "Rain loop.wav", mimeType: "audio/wav", buffer: wav() });
  const card = page.getByRole("button", { name: "Rain loop", exact: true });
  await expect(card).toBeVisible({ timeout: 30_000 });
  await card.click();
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await expect(inspector.locator("audio")).toHaveAttribute("src", /\/api\/media\/ast_/);
  const download = await page.request.get((await inspector.getByRole("link", { name: /^download$/i }).getAttribute("href"))!);
  expect(download.ok()).toBe(true);
  expect(download.headers()["content-disposition"]).toContain(".wav");
  await inspector.getByRole("button", { name: /^rename$/i }).click();
  await page.getByLabel(/^name$/i).fill("Rain bed");
  await page.getByRole("button", { name: /^save$/i }).click();
  await expect(page.getByRole("button", { name: "Rain bed", exact: true })).toBeVisible();
  await inspector.getByRole("button", { name: /^actions for /i }).click();
  await inspector.getByRole("menuitem", { name: /^delete$/i }).click();
  await page.getByRole("dialog").getByRole("button", { name: /^delete$/i }).click();
  await expect(page.getByText("No sounds yet.")).toBeVisible();
});

test("a file that is not sound is refused with a reason", async ({ page }) => {
  await page.goto("/library/audio");
  await page.locator('input[type="file"]').setInputFiles({ name: "fake.wav", mimeType: "audio/wav", buffer: Buffer.from("not audio at all") });
  await expect(page.getByText(/not readable audio/i)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("No sounds yet.")).toBeVisible();
});
