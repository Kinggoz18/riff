import { expect, test, type Page } from "./test";

function apiKey(method: string, url: string): string {
  const path = url.replace(/^https?:\/\/[^/]+/, "");
  return `${method} ${path}`;
}

async function waitInteractive(page: Page) {
  await expect(page.getByRole("heading").first()).toBeVisible();
  await page.waitForFunction(() => document.querySelectorAll("main .skeleton").length === 0);
}

test.beforeEach(async ({ page }) => {
  await page.request.put("/api/settings", {
    data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 },
  });
});

test("rail routes become interactive without duplicate API reads", async ({ page }, info) => {
  test.setTimeout(60_000);
  await page.goto("/generate");
  await waitInteractive(page);
  const mobile = info.project.name === "mobile";
  if (mobile) {
    await page.getByRole("button", { name: /^menu$/i }).click();
    await expect(page.getByRole("dialog", { name: /^menu$/i })).toBeVisible();
  }
  const nav = (mobile ? page.getByRole("dialog", { name: /^menu$/i }) : page).getByRole("navigation", { name: /^app$/i });
  const items = await nav.getByRole("link").evaluateAll((nodes) =>
    nodes.map((el) => ({ href: (el as HTMLAnchorElement).getAttribute("href") ?? "", name: el.textContent?.trim() ?? "" })),
  );
  expect(items.length).toBeGreaterThan(3);

  for (const item of items) {
    if (!item.href || item.href.startsWith("http")) continue;
    const api: string[] = [];
    const onReq = (req: { method: () => string; url: () => string; resourceType: () => string }) => {
      const type = req.resourceType();
      if (type !== "fetch" && type !== "xhr") return;
      const url = req.url();
      if (!url.includes("/api/")) return;
      api.push(apiKey(req.method(), url));
    };
    page.on("request", onReq);
    if (mobile) {
      const dialog = page.getByRole("dialog", { name: /^menu$/i });
      if (!(await dialog.isVisible())) {
        await page.getByRole("button", { name: /^menu$/i }).click();
        await expect(dialog).toBeVisible();
      }
      await dialog.getByRole("link", { name: item.name, exact: true }).click();
    } else {
      await page.getByRole("navigation", { name: /^app$/i }).getByRole("link", { name: item.name, exact: true }).click();
    }
    await waitInteractive(page);
    await page.waitForTimeout(250);
    page.off("request", onReq);
    const dups = api.filter((key, i) => api.indexOf(key) !== i);
    expect(dups, `${item.href} repeated ${dups.join(", ")}`).toEqual([]);
  }
});

test("repeated rail navigation retains one usage stream", async ({ page }, info) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => {
    const NativeEventSource = window.EventSource;
    const streams: EventSource[] = [];
    Object.assign(window, { usageStreams: streams });
    window.EventSource = class extends NativeEventSource {
      constructor(url: string | URL, options?: EventSourceInit) {
        super(url, options);
        if (String(url).includes("/api/usage/events")) streams.push(this);
      }
    };
  });
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  let connections = 0;
  page.on("request", request => {
    if (new URL(request.url()).pathname === "/api/usage/events") connections++;
  });
  await page.goto("/generate");
  await waitInteractive(page);
  const streamState = () => page.evaluate(() => {
    const streams = (window as unknown as { usageStreams: EventSource[] }).usageStreams;
    return { created: streams.length, open: streams.filter(stream => stream.readyState === EventSource.OPEN).length };
  });
  await expect.poll(streamState).toEqual({ created: 1, open: 1 });
  for (let round = 0; round < 6; round++) {
    for (const name of ["Editor", "Assets", "History", "Create"]) {
      const mobile = info.project.name === "mobile";
      if (mobile) await page.getByRole("button", { name: /^menu$/i }).click();
      const nav = mobile ? page.getByRole("dialog", { name: /^menu$/i }) : page.getByRole("navigation", { name: /^app$/i });
      await nav.getByRole("link", { name, exact: true }).click();
      await waitInteractive(page);
      await expect(page.locator("[data-spent]").filter({ visible: true }).first()).toContainText(/Spent \$/);
      expect(await streamState()).toEqual({ created: 1, open: 1 });
    }
  }
  expect(connections).toBe(1);
  expect(errors).toEqual([]);
});
