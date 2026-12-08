import { expect, test, type Page } from "./test";
import { pickSelect, shotDir, snap } from "./shot";


const emptyRoles = {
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

const emptyLists = {
  planner: [],
  image: [],
  imageEdit: [],
  videoPreview: [],
  videoFinal: [],
  qaVision: [],
  describe: [],
  depth: [],
  segment: [],
  stemSplit: [],
  upscale: [],
  videoEdit: [],
  sfx: [],
  speech: [],
  lipSync: [],
  music: [],
};

const lists = {
  planner: [{ id: "p/1", name: "Planner One", price: null, provider: "replicate" }],
  image: [{ id: "i/1", name: "Image One", price: null, provider: "replicate" }],
  imageEdit: [{ id: "ie/1", name: "Image Edit One", price: null, provider: "replicate" }],
  videoPreview: [{ id: "v/1", name: "Video One", price: null, provider: "replicate" }],
  videoFinal: [{ id: "v/2", name: "Final One", price: null, provider: "replicate" }],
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

const modelsShotDir = shotDir("models");

test.beforeEach(async ({ page }) => {
  await page.request.put("/api/settings", {
    data: {
      onboarded: true,
      storage: { kind: "local", localDir: "files" },
      retentionDays: 14,
      modelRoles: emptyRoles,
    },
  });
});

async function mockEmptyModels(page: Page) {
  await page.route("**/api/settings/models", async (route) => {
    await route.fulfill({ json: { ok: true, modelCount: 0, lists: emptyLists, roles: emptyRoles, deadPins: [], connected: [] } });
  });
}

const qualityChoice = (page: Page, name: string) => page.getByRole("radio", { name, exact: true });

test("settings without a key shows the default tier and model guidance", async ({ page }, info) => {
  await mockEmptyModels(page);
  await page.goto("/settings/models");
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
  await expect(qualityChoice(page, "Medium")).toBeChecked();
  // Medium plans with the High planner.
  await expect(page.locator("[data-preset-models]")).toContainText("Claude Opus 4.6");
  await qualityChoice(page, "Custom").click();
  await expect(page.getByText("Claude Opus 4.6", { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/add a key to browse models/i)).toBeVisible();
  await expect(page.getByText("No Replicate key is saved.")).toHaveCount(0);
  await expect(page.getByText("The key was rejected.")).toHaveCount(0);
  await snap(page, modelsShotDir, info, "settings-models-custom");
});

test("quality high sets every role", async ({ page }, info) => {
  await mockEmptyModels(page);
  await page.goto("/settings/models");
  await qualityChoice(page, "High").click();
  await expect(qualityChoice(page, "High")).toBeChecked();
  await expect(page.getByRole("textbox", { name: "Planner", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(async () => {
    const { modelRoles } = await (await page.request.get("/api/settings")).json() as { modelRoles: Record<keyof typeof emptyRoles, string> };
    return { missing: Object.keys(emptyRoles).filter(role => !modelRoles[role as keyof typeof emptyRoles]), planner: modelRoles.planner, videoFinal: modelRoles.videoFinal };
  }).toEqual({ missing: [], planner: "replicate:anthropic/claude-opus-4.6", videoFinal: "replicate:google/veo-3.1" });
  await snap(page, modelsShotDir, info, "settings-quality-high");
});

test("Settings keeps a single section and Models only shows role controls under Custom", async ({ page }, info) => {
  await mockEmptyModels(page);
  await page.goto("/settings/models");
  await expect(page.locator(".settings-workspace .kit-canvas-header")).toHaveCount(1);
  await expect(page.locator(".settings-workspace .tab-chevron, .settings-workspace [data-pane-toggle]")).toHaveCount(0);
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Planner", exact: true })).toHaveCount(0);
  if (info.project.name === "mobile") {
    await expect(page.getByRole("combobox", { name: "Settings section" })).toBeVisible();
  } else {
    const nav = page.getByRole("navigation", { name: "Settings", exact: true });
    await expect(nav.getByRole("link")).toHaveText(["Keys", "Appearance", "Storage", "Models", "Quality", "Budget", "Extensions", "Advanced"]);
    await expect(nav.getByRole("link", { name: "Models", exact: true })).toHaveAttribute("aria-current", "page");
  }
  await snap(page, modelsShotDir, info, "settings-models");
});

test("Settings keeps its section navigation while the form is loading and after a failed read", async ({ page }, info) => {
  let respond = () => {};
  const wait = new Promise<void>(resolve => { respond = resolve; });
  await page.route("**/api/settings", async route => {
    await wait;
    await route.fulfill({ status: 503, json: { message: "Settings could not be loaded.", hint: "Reload the page." } });
  });
  await page.goto("/settings/quality", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
  await expect(page.locator(".settings-form .skeleton").first()).toBeVisible();
  await snap(page, modelsShotDir, info, "settings-loading", false);
  respond();
  await expect(page.getByRole("alert").filter({ hasText: "Settings could not be loaded." })).toBeVisible();
  await snap(page, modelsShotDir, info, "settings-error");
  await page.unroute("**/api/settings");
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(page.getByRole("radio", { name: /^Careful/ })).toBeVisible();
});

test("Quality is one choice, Careful or Fast, and settings saved before it keep working", async ({ page }, info) => {
  // A mix saved before the choice existed stands, and is named as the person's own.
  await page.request.put("/api/settings", { data: { qa: { autoReshoot: false, gateMotion: false, measureFixes: false, pictureCheck: true }, recast: { autoRetry: false } } });
  await page.goto("/settings/quality");
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  const careful = page.getByRole("radio", { name: /^Careful/ }), fast = page.getByRole("radio", { name: /^Fast/ });
  await expect(careful).not.toBeChecked(); await expect(fast).not.toBeChecked();
  await expect(page.locator("[data-quality-own]")).toBeVisible();
  await careful.check();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.reload();
  await expect(careful).toBeChecked();
  await expect(page.locator("[data-quality-own]")).toHaveCount(0);
  const saved = await (await page.request.get("/api/settings")).json();
  expect(saved.qa).toMatchObject({ mode: "careful", autoReshoot: true, gateMotion: true, checkEveryDraft: true, planInPasses: true, planReview: true, pictureCheck: true, measureFixes: true });
  expect(saved.recast.autoRetry).toBe(true);
  await snap(page, modelsShotDir, info, "settings-quality");
  await fast.check();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  const after = await (await page.request.get("/api/settings")).json();
  expect(after.qa).toMatchObject({ mode: "fast", autoReshoot: false, planInPasses: false, planReview: false, pictureCheck: false, measureFixes: false });
  // Left as other specs expect it.
  await page.request.put("/api/settings", { data: { qa: { autoReshoot: false, gateMotion: false, checkEveryDraft: true, planInPasses: false, planReview: true, pictureCheck: true, measureFixes: false }, recast: { autoRetry: false } } });
});

test("changing one role marks the preset custom", async ({ page }) => {
  // The Medium level's own set is read from the app (Medium chosen and saved through the page), so this spec follows the
  // preset when a model in it changes. A copy of the set written here went stale and failed for that reason alone.
  await mockEmptyModels(page);
  await page.goto("/settings/models");
  const save = page.getByRole("button", { name: "Save", exact: true });
  // Another level is saved first, so choosing Medium is a change the page will save; each save is waited for, so the set
  // read back is Medium's and not what an earlier test left.
  for (const level of ["High", "Medium"]) {
    await qualityChoice(page, level).click();
    await Promise.all([page.waitForResponse((res) => res.url().includes("/api/settings") && res.request().method() !== "GET"), save.click()]);
  }
  let MEDIUM: Record<string, string> = {};
  await expect.poll(async () => { MEDIUM = ((await (await page.request.get("/api/settings")).json()) as { modelRoles: Record<string, string> }).modelRoles; return Boolean(MEDIUM.planner && MEDIUM.videoFinal); }).toBe(true);
  await page.unroute("**/api/settings/models");
  const mediumLists = {
    ...lists,
    planner: [
      { id: MEDIUM.planner!.replace(/^[a-z]+:/, ""), name: "The Medium planner", price: null, provider: MEDIUM.planner!.split(":")[0]! },
      { id: "p/1", name: "Planner One", price: null, provider: "replicate" },
    ],
  };
  await page.route("**/api/settings/models", async (route) => {
    await route.fulfill({
      json: {
        ok: true,
        modelCount: 10,
        lists: mediumLists,
        // The Medium level's own set, read from the app, so this spec follows the preset when a model in it changes.
        roles: MEDIUM,
        deadPins: [],
      },
    });
  });
  await page.goto("/settings/models");
  await expect(qualityChoice(page, "Medium")).toBeChecked();
  await expect(qualityChoice(page, "Custom")).not.toBeChecked();
  // The role table is only there under Custom.
  await expect(page.getByRole("combobox", { name: /^planner$/i })).toHaveCount(0);
  await qualityChoice(page, "Custom").click();
  await page.getByRole("combobox", { name: /^planner$/i }).fill("p/1");
  await expect(qualityChoice(page, "Custom")).toBeChecked();
  await expect(page.getByText(/choose a listed model or paste/i)).toBeVisible();
});

test("custom quality accepts a pinned model version", async ({ page }, info) => {
  await page.goto("/settings/models");
  await qualityChoice(page, "Custom").click();
  await expect(page.getByText(/choose a listed model or paste/i)).toBeVisible();
  const pinned = "cjwbw/depth-anything:e5b0454205013708df48492a13a8ee4b3c412173362fc56c6b5558eb54e527e5";
  await pickSelect(page, /^depth provider$/i, /^replicate$/i);
  await page.getByLabel(/^depth$/i).fill(pinned);
  await page.getByRole("button", { name: /^save$/i }).click();
  await expect(page.getByText(/^saved$/i)).toBeVisible();
  await page.reload();
  await expect(qualityChoice(page, "Custom")).toBeChecked();
  await expect(page.getByLabel(/^depth$/i)).toBeHidden();
  await snap(page, modelsShotDir, info, "settings-custom-collapsed");
  await page.getByText("Model roles", { exact: true }).click();
  await expect(page.getByLabel(/^depth$/i)).toHaveValue(pinned);
});

test("settings sections split by route and each has save", async ({ page }, info) => {
  await page.goto("/settings");
  await expect(page).toHaveURL(/\/settings\/keys/);
  await expect(page.getByLabel(/^replicate key$/i)).toBeVisible();
  await expect(page.getByRole("button", { name: /^save$/i })).toBeVisible();
  if (info.project.name === "mobile") {
    await pickSelect(page, /^settings section$/i, /^storage$/i);
  } else {
    await page.getByRole("navigation", { name: /^settings$/i }).getByRole("link", { name: /^storage$/i }).click();
  }
  await expect(page).toHaveURL(/\/settings\/storage/);
  await expect(page.getByRole("button", { name: /^local$/i })).toBeVisible();
  await page.goto("/settings/budget");
  await expect(page.getByLabel(/^job calls$/i)).toBeVisible();
  await page.goto("/settings/advanced");
  await expect(page.getByLabel(/delete failed jobs/i)).toBeVisible();
  await snap(page, modelsShotDir, info, "settings-advanced");
});

test("Choose models for me saves from Advanced and survives a reload", async ({ page }) => {
  await page.request.put("/api/settings", { data: { routingMode: "settings" } });
  await page.goto("/settings/advanced");
  const box = page.getByLabel(/^choose models for me$/i);
  await expect(box).not.toBeChecked();
  await box.check();
  await page.getByRole("button", { name: /^save$/i }).click();
  await expect.poll(async () => (await (await page.request.get("/api/settings")).json()).routingMode).toBe("auto");
  await page.reload();
  await expect(page.getByLabel(/^choose models for me$/i)).toBeChecked();
  await page.getByLabel(/^choose models for me$/i).uncheck();
  await page.getByRole("button", { name: /^save$/i }).click();
  await expect.poll(async () => (await (await page.request.get("/api/settings")).json()).routingMode).toBe("settings");
});

test("the MCP spending switch is off by default and saves from Advanced", async ({ page }) => {
  await page.goto("/settings/advanced");
  const box = page.getByLabel(/let other apps start paid jobs/i);
  await expect(box).not.toBeChecked();
  await box.check();
  await page.getByRole("button", { name: /^save$/i }).click();
  await expect.poll(async () => (await (await page.request.get("/api/settings")).json()).mcpSpend).toBe(true);
  await page.request.put("/api/settings", { data: { mcpSpend: false } });
});


test("preset warnings follow selected picks and Custom lists only the selected provider", async ({ page }, info) => {
  await page.route("**/api/settings/models", route => route.fulfill({ json: {
    lists: { ...emptyLists, image: [
      { id: "bytedance/seedream-4.5", name: "Seedream 4.5", provider: "replicate", price: null },
      { id: "other/image", name: "Other Image", provider: "replicate", price: null },
      { id: "fal-ai/painter", name: "Fal Painter", provider: "fal", price: null },
    ] }, roles: emptyRoles,
    deadPins: [{ role: "image", id: "bytedance/seedream-4.5", provider: "replicate" }],
  } }));
  await page.goto("/settings/models");
  await expect(page.locator(".settings-form").getByRole("alert")).toHaveCount(0);
  for (const tier of ["Low", "High", "Medium"]) {
    await qualityChoice(page, tier).click();
    await expect(page.locator(".settings-form").getByRole("alert")).toHaveCount(0);
    await expect(page.locator("[data-preset-models] > div")).toHaveCount(16);
  }
  await qualityChoice(page, "Custom").click();
  await page.getByRole("button", { name: "Image options", exact: true }).click();
  await expect(page.getByRole("option", { name: /Seedream 4.5/ })).toBeVisible();
  await expect(page.getByRole("option", { name: /Fal Painter/ })).toHaveCount(0);
  await page.getByRole("option", { name: /Other Image/ }).click();
  await expect(page.getByRole("combobox", { name: "Image", exact: true })).toHaveValue("other/image");
  await expect(page.locator(".settings-form").getByRole("alert")).toHaveCount(0);
  await pickSelect(page, /^image provider$/i, /^fal$/i);
  const model = page.getByRole("combobox", { name: "Image", exact: true });
  await expect(model).toHaveValue("fal-ai/painter");
  await model.fill("");
  await expect(page.getByRole("combobox", { name: "Image provider", exact: true })).toContainText("Fal");
  await model.fill("painter");
  await model.press("ArrowDown");
  await model.press("Enter");
  await expect(model).toHaveValue("fal-ai/painter");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await page.getByRole("button", { name: "Refresh model list", exact: true }).click();
  await expect(model).toHaveValue("fal-ai/painter");
  await page.getByRole("button", { name: "Image options", exact: true }).click();
  await expect(page.getByRole("option", { name: /Fal Painter/ })).toBeVisible();
  await snap(page, shotDir("models-2"), info, "model-dropdown", false);
  await model.press("Escape");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  expect((await (await page.request.get("/api/settings")).json()).modelRoles.image).toBe("fal:fal-ai/painter");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await snap(page, shotDir("models-2"), info, "custom-models");
});

test("the Recast video model picker says what each choice does and saves the one-step choice", async ({ page }, info) => {
  await mockEmptyModels(page);
  await page.goto("/settings/models");
  const says = page.locator("[data-recast-model-says]");
  await expect(says).toContainText("checks every shot");
  await pickSelect(page, /^recast video model$/i, /^one-step recast/i);
  await expect(says).toContainText("in one pass");
  await expect(says).toContainText("Say who becomes whom");
  await expect(says).not.toContainText(/untested|unproven|not tested/i);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  expect((await (await page.request.get("/api/settings")).json()).recast.videoModel).toBe("fal-one-step");
  await page.reload();
  await expect(says).toContainText("in one pass");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await snap(page, modelsShotDir, info, "settings-recast-one-step");
  await pickSelect(page, /^recast video model$/i, /^riff's recast \(kling omni/i);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  expect((await (await page.request.get("/api/settings")).json()).recast.videoModel).toBe("replicate-omni");
});
