import { expect, test, type Page } from "./test";
import { hideDevBadge, shotDir, snap } from "./shot";

const setupDir = shotDir("onboarding");

const lists = {
  planner: [{ id: "p/1", name: "Planner One", price: null, provider: "replicate" }],
  image: [{ id: "i/1", name: "Image One", price: null, provider: "replicate" }],
  imageEdit: [{ id: "ie/1", name: "Image Edit One", price: null, provider: "replicate" }],
  videoPreview: [{ id: "v/1", name: "Video One", price: "$0.12", provider: "replicate" }],
  videoFinal: [{ id: "v/1", name: "Video One", price: "$0.12", provider: "replicate" }],
  qaVision: [{ id: "q/1", name: "Vision One", price: null, provider: "replicate" }],
  describe: [{ id: "d/1", name: "Describe One", price: null, provider: "replicate" }],
  depth: [{ id: "dep/1", name: "Depth One", price: null, provider: "replicate" }],
  segment: [{ id: "seg/1", name: "Segment One", price: null, provider: "replicate" }],
  stemSplit: [{ id: "stem/1", name: "Stem One", price: null, provider: "replicate" }],
  upscale: [{ id: "up/1", name: "Upscale One", price: null, provider: "replicate" }],
  videoEdit: [{ id: "edit/1", name: "Edit One", price: null, provider: "replicate" }],
  sfx: [{ id: "sfx/1", name: "Sound One", price: null, provider: "replicate" }],
  speech: [{ id: "speech/1", name: "Speech One", price: null, provider: "replicate" }],
  lipSync: [{ id: "lip/1", name: "Lip One", price: null, provider: "replicate" }],
  music: [{ id: "music/1", name: "Music One", price: null, provider: "replicate" }],
};

const roles = {
  planner: "",
  image: "",
  imageEdit: "",
  videoPreview: "",
  videoFinal: "",
  qaVision: "",
  describe: "",
  depth: "",
  segment: "",
  stemSplit: "",
  upscale: "",
  videoEdit: "",
  sfx: "",
  speech: "",
  lipSync: "",
  music: "",
};

async function mockModels(page: Page) {
  await page.route("**/api/settings/models", async (route) => {
    await route.fulfill({ json: { ok: true, modelCount: 10, lists, roles, deadPins: [] } });
  });
}

type KeyMock = unknown | ((provider: string) => { status?: number; json: unknown });

async function mockKey(page: Page, body: KeyMock) {
  await page.route("**/api/settings/test-key", async (route) => {
    const raw = route.request().postDataJSON() as { provider?: string } | null;
    const provider = typeof raw?.provider === "string" ? raw.provider : "replicate";
    if (typeof body === "function") {
      const part = body(provider);
      await route.fulfill({ status: part.status ?? 200, json: part.json });
      return;
    }
    await route.fulfill({ status: 200, json: body });
  });
}

test.beforeEach(async ({ page }) => {
  await mockModels(page);
  await page.request.put("/api/settings", {
    data: {
      onboarded: false,
      modelRoles: roles,
      storage: { kind: "local", localDir: "files" },
      retentionDays: 14,
      replicateKey: "",
      falKey: "",
    },
  });
});

test("onboarding empty key stays disabled", async ({ page }, info) => {
  await page.goto("/onboarding?step=key");
  await expect(page.getByRole("heading", { name: "Which keys will you use?" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Setup steps" }).getByRole("link")).toHaveText(["Keys", "Storage", "Quality"]);
  await expect(page.locator(".welcome-workspace .tab-chevron, [data-pane-toggle], [data-pane=project], .kit-rail")).toHaveCount(0);
  await expect(page.locator(".welcome-card .btn-primary")).toHaveCount(1);
  await expect(page.getByText("Optional Fal key")).toBeVisible();
  await expect(page.getByLabel(/^fal key$/i)).toBeHidden();
  const next = page.getByRole("button", { name: /next: storage/i });
  await expect(next).toBeDisabled();
  await snap(page, setupDir, info, "onboarding-keys-empty");
  await page.getByRole("button", { name: /^test key$/i }).click();
  await expect(page.getByText("Paste a key to continue.")).toBeVisible();
  await expect(next).toBeDisabled();
});

test("onboarding mocked key shows the model count", async ({ page }, info) => {
  await mockKey(page, { ok: true, modelCount: 214, lists, roles, deadPins: [] });
  await page.goto("/onboarding?step=key");
  await page.getByLabel(/^api key$/i).fill("test-token-value");
  await page.getByRole("button", { name: /^test key$/i }).click();
  await expect(page.getByText("Connected. 214 models ready.")).toBeVisible();
  await expect(page.getByText("Key works")).toBeVisible();
  await expect(page.getByRole("button", { name: /next: storage/i })).toBeEnabled();
  const dir = shotDir("onboarding-2");
  await hideDevBadge(page);
  const name = info.project.name === "mobile" ? "onboarding-key-390.png" : "onboarding-key-1440.png";
  await page.screenshot({ path: `${dir}/${name}`, fullPage: true });
});

test("onboarding rejected key shows the hint", async ({ page }, info) => {
  await mockKey(page, () => ({ status: 400, json: { message: "The key was rejected.", hint: "Check the key and test again." } }));
  await page.goto("/onboarding?step=key");
  await page.getByLabel(/^api key$/i).fill("bad-token");
  await page.getByRole("button", { name: /^test key$/i }).click();
  await expect(page.getByText("The key was rejected.")).toBeVisible();
  await expect(page.getByText("Check the key and test again.")).toBeVisible();
  await snap(page, setupDir, info, "onboarding-key-error");
  await expect(page.getByRole("button", { name: /next: storage/i })).toBeDisabled();
});

test("test key checks only filled fields", async ({ page }) => {
  const seen: string[] = [];
  await mockKey(page, (provider: string) => {
    seen.push(provider);
    return {
      json: {
        ok: true,
        modelCount: provider === "fal" ? 17 : 21,
        lists,
        roles,
        deadPins: [],
      },
    };
  });
  await page.goto("/onboarding?step=key");
  await expect(page.getByRole("button", { name: /test fal key/i })).toHaveCount(0);
  await page.getByText("Optional Fal key").click();
  await page.getByLabel(/^fal key$/i).fill("fal-token-value");
  await page.getByRole("button", { name: /^test key$/i }).click();
  await expect(page.getByText("Connected. 17 models ready.")).toBeVisible();
  await expect(page.getByRole("button", { name: /next: storage/i })).toBeEnabled();
  expect(seen).toEqual(["fal"]);
  seen.length = 0;
  await page.getByLabel(/^api key$/i).fill("rep-token-value");
  await page.getByLabel(/^fal key$/i).fill("fal-token-two");
  await page.getByRole("button", { name: /^test key$/i }).click();
  await expect(page.getByText("Connected. 21 models ready.")).toBeVisible();
  await expect(page.getByText("Connected. 17 models ready.")).toBeVisible();
  expect(seen).toEqual(["replicate", "fal"]);
});

test("storage primary stays disabled until the test route returns success", async ({ page }) => {
  await page.goto("/onboarding?step=storage");
  await page.getByRole("button", { name: "Use a bucket", exact: true }).click();
  const next = page.getByRole("button", { name: /next: quality/i });
  await expect(next).toBeDisabled();
  await page.route("**/api/settings/test-storage", async (route) => {
    await route.fulfill({ json: { ok: true, latencyMs: 12 } });
  });
  await page.getByLabel(/^endpoint/i).fill("https://s3.example.test");
  await page.getByLabel(/^region/i).fill("auto");
  await page.getByLabel(/^bucket/i).fill("riff");
  await page.getByLabel(/^access key/i).fill("AKIA");
  await page.getByLabel(/^secret/i).fill("secret");
  await page.getByRole("button", { name: /test connection/i }).click();
  await expect(page.getByText("Connected. 12 ms.")).toBeVisible();
  await expect(next).toBeEnabled();
});

test("local storage enables next without a bucket", async ({ page }, info) => {
  await page.goto("/onboarding?step=storage");
  await expect(page.getByText("Files stay in the data folder on this computer.")).toBeVisible();
  await expect(page.getByLabel(/^endpoint/i)).toHaveCount(0);
  await snap(page, setupDir, info, "onboarding-storage-local");
  await expect(page.getByRole("button", { name: /next: quality/i })).toBeEnabled();
});

test("done sets onboarded", async ({ page }) => {
  await mockKey(page, { ok: true, modelCount: 10, lists, roles, deadPins: [] });
  await page.goto("/onboarding?step=key");
  await page.getByLabel(/^api key$/i).fill("test-token-value");
  await page.getByRole("button", { name: /^test key$/i }).click();
  await expect(page.getByText("Connected. 10 models ready.")).toBeVisible();
  await page.getByRole("button", { name: /next: storage/i }).click();
  await expect(page.getByRole("button", { name: /next: quality/i })).toBeEnabled();
  await page.getByRole("button", { name: /next: quality/i }).click();
  await expect(page.getByLabel(/^planner$/i)).toBeHidden();
  await page.getByText("Model roles", { exact: true }).click();
  await page.getByRole("button", { name: "Customize roles", exact: true }).click();
  const customIds: Array<[RegExp, string]> = [
    [/^planner$/i, "p/1"],
    [/^image$/i, "i/1"],
    [/^image edit$/i, "ie/1"],
    [/^video preview$/i, "replicate:v/1"],
    [/^video final$/i, "v/1"],
    [/^qa vision$/i, "q/1"],
    [/^describe$/i, "d/1"],
    [/^depth$/i, "replicate:dep/1"],
    [/^segment$/i, "replicate:seg/1"],
    [/^stem split$/i, "replicate:stem/1"],
    [/^upscale$/i, "up/1"],
    [/^video edit$/i, "edit/1"],
    [/^sound effects$/i, "sfx/1"],
    [/^speech$/i, "speech/1"],
    [/^lip sync$/i, "lip/1"],
    [/^music$/i, "replicate:music/1"],
  ];
  for (const [label, id] of customIds) {
    await page.getByRole("combobox", { name: label }).fill(id);
  }
  await expect(page.getByRole("button", { name: /^done$/i })).toBeEnabled();
  await page.getByRole("button", { name: /^done$/i }).click();
  await expect(page.getByRole("heading", { name: /^what are we making\?$/i })).toBeVisible();
  await expect(page).not.toHaveURL(/onboarding/);
  await expect(page.getByLabel("Describe what you want to make", { exact: true })).toBeFocused();
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /^what are we making\?$/i })).toBeVisible();
  await expect(page).not.toHaveURL(/onboarding/);
});

test("settings load error", async ({ page }) => {
  await page.route("**/api/settings", async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({ status: 500, json: { message: "Settings could not be loaded.", hint: "Reload the page." } });
      return;
    }
    await route.continue();
  });
  await page.goto("/settings");
  await expect(page.getByText("Settings could not be loaded.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again", exact: true })).toBeVisible();
});

test("one provider explains missing roles and storage prerequisites", async ({ page }, info) => {
  await mockKey(page, { ok: true, modelCount: 10, lists, roles, deadPins: [] });
  await page.goto("/onboarding?step=key");
  await page.getByLabel(/^api key$/i).fill("test-token-value");
  await page.getByRole("button", { name: /^test key$/i }).click();
  await page.getByRole("button", { name: /next: storage/i }).click();
  await expect(page.getByText(/Live generation needs a bucket/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Set up R2" })).toHaveAttribute("href", "/guide/r2");
  await page.getByRole("button", { name: /next: quality/i }).click();
  await expect(page.getByRole("combobox", { name: /^quality$/i })).toBeVisible();
  await expect(page.getByRole("combobox", { name: /^quality$/i })).toContainText(/medium/i);
  await expect(page.getByRole("list", { name: "Model readiness" })).toHaveCount(0);
  await expect(page.getByLabel(/^planner$/i)).toBeHidden();
  await expect(page.getByText(/Each role needs a connected model/)).toBeVisible();
  await expect(page.getByRole("link", { name: /Quality in the guide/i })).toHaveAttribute("href", "/guide/quality#faces");
  await expect(page.getByRole("button", { name: /^done$/i })).toBeDisabled();
  await hideDevBadge(page);
  const dir = shotDir("onboarding-3");
  await page.screenshot({ path: `${dir}/roles-${info.project.name}.png`, fullPage: true });
});

test("setup loading recovers in its frame", async ({ page }, info) => {
  let release = () => {};
  const wait = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/settings", async route => {
    await wait;
    await route.fulfill({ status: 503, json: { message: "Setup could not be loaded.", hint: "Try again." } });
  });
  await page.goto("/onboarding?step=key", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".welcome-card .skeleton").first()).toBeVisible();
  await snap(page, setupDir, info, "onboarding-loading", false);
  release();
  await expect(page.getByRole("region", { name: "Setup" }).getByRole("alert")).toContainText("Setup could not be loaded.");
  await snap(page, setupDir, info, "onboarding-load-error");
  await page.unroute("**/api/settings");
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Which keys will you use?" })).toBeVisible();
});
