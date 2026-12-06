import AxeBuilder from "@axe-core/playwright";
import { seedAssetReference } from "./assets-fixture";
import { expect, test, type Page } from "./test";
import { createSection, pickSelect, shotDir, snap } from "./shot";

const dir = shotDir("a11y");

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
};

async function expectContrast(page: Page) {
  // A pane fades in as it opens. Colours are read once it has finished, so a half-faded word is not taken for a faint one.
  await page.evaluate(() => Promise.all(document.getAnimations().filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity).map((animation) => animation.finished.catch(() => undefined))));
  const results = await new AxeBuilder({ page }).withRules(["color-contrast"]).analyze();
  expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([]);
}

test("onboarding contrast meets aa", async ({ page }, info) => {
  await page.request.put("/api/settings", {
    data: { onboarded: false, modelRoles: emptyRoles, storage: { kind: "local", localDir: "files" }, retentionDays: 14 },
  });
  await page.goto("/onboarding?step=key");
  await expect(page.getByRole("heading", { name: "Which keys will you use?" })).toBeVisible();
  await expectContrast(page);
  await snap(page, dir, info, "onboarding-contrast");
});

test("not found contrast meets aa", async ({ page }, info) => {
  await page.goto("/does-not-exist");
  await expect(page.getByRole("link", { name: "Go home", exact: true })).toBeVisible();
  await expectContrast(page);
  await snap(page, dir, info, "not-found-contrast");
});

test("settings models contrast meets aa", async ({ page }, info) => {
  await page.request.put("/api/settings", {
    data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 },
  });
  await page.goto("/settings/models");
  await expect(page.getByRole("heading", { name: /^settings$/i })).toBeVisible();
  await expectContrast(page);
  await snap(page, dir, info, "settings-models-contrast");
});

test("settings quality contrast meets aa", async ({ page }, info) => {
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" } } });
  await page.goto("/settings/quality");
  await expect(page.getByRole("radio", { name: /^Careful/ })).toBeVisible();
  await expectContrast(page);
  await snap(page, dir, info, "settings-quality-contrast");
});

test("generate contrast meets aa", async ({ page }, info) => {
  await page.request.put("/api/settings", {
    data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 },
  });
  await page.goto("/generate");
  await expect(page.getByRole("heading", { name: /^create$/i })).toBeVisible();
  await expectContrast(page);
  await snap(page, dir, info, "generate-contrast");
});

test("library contrast meets aa", async ({ page }, info) => {
  await page.request.put("/api/settings", {
    data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 },
  });
  const row = await seedAssetReference(page, "Contrast fixture");
  await page.goto(`/library?filter=references&id=${row.id}`);
  await expect(page.getByRole("heading", { name: /^assets$/i })).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Inspector" }).getByText("Contrast fixture", { exact: true })).toBeVisible();
  await expectContrast(page);
  await snap(page, dir, info, "library-contrast");
});

test("guide contrast meets aa", async ({ page }, info) => {
  await page.request.put("/api/settings", {
    data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 },
  });
  await page.goto("/guide");
  await expect(page.getByRole("heading", { name: "Getting started", level: 1 })).toBeVisible();
  await expectContrast(page);
  await snap(page, dir, info, "guide-contrast");
});

test("home and catalog contrast meets aa", async ({ page }, info) => {
  await page.request.put("/api/settings", {
    data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 },
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /^what are we making\?$/i })).toBeVisible();
  await expectContrast(page);
  await snap(page, dir, info, "home-contrast");
  await page.goto("/explore");
  await expect(page.getByRole("heading", { name: "Made in Riff", exact: true })).toBeVisible();
  await expectContrast(page);
  await snap(page, dir, info, "explore-contrast");
});

test("tool page contrast meets aa", async ({ page }, info) => {
  await page.request.put("/api/settings", {
    data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 },
  });
  await page.goto("/tools/video");
  await expect(page.getByRole("heading", { name: /^video$/i })).toBeVisible();
  await expectContrast(page);
  await snap(page, dir, info, "tool-video-contrast");
});

test("feature page contrast meets aa", async ({ page }, info) => {
  await page.request.put("/api/settings", {
    data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 },
  });
  await page.goto("/features/cameras");
  await expect(page.getByRole("heading", { name: /^cameras$/i })).toBeVisible();
  await expectContrast(page);
  await snap(page, dir, info, "feature-cameras-contrast");
});

test("qa feature page contrast meets aa", async ({ page }, info) => {
  await page.request.put("/api/settings", {
    data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 },
  });
  await page.goto("/features/qa");
  await expect(page.getByRole("heading", { name: /^qa$/i })).toBeVisible();
  await expectContrast(page);
  await snap(page, dir, info, "feature-qa-contrast");
});

test("auto-tags feature page contrast meets aa", async ({ page }, info) => {
  await page.request.put("/api/settings", {
    data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 },
  });
  await page.goto("/features/auto-tags");
  await expect(page.getByRole("heading", { name: /^auto-tags$/i })).toBeVisible();
  await expectContrast(page);
  await snap(page, dir, info, "feature-auto-tags-contrast");
});

test("reshoot feature page contrast meets aa", async ({ page }, info) => {
  await page.request.put("/api/settings", {
    data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 },
  });
  await page.goto("/features/reshoot");
  await expect(page.getByRole("heading", { name: /^reshoot$/i })).toBeVisible();
  await expectContrast(page);
  await snap(page, dir, info, "feature-reshoot-contrast");
});

test("recast contrast meets aa", async ({ page }, info) => {
  await page.request.put("/api/settings", {
    data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 },
  });
  await page.goto("/recast");
  await expect(page.getByRole("heading", { name: /^recast$/i })).toBeVisible();
  await expectContrast(page);
  await snap(page, dir, info, "recast-contrast");
});

test("usage contrast meets aa", async ({ page }, info) => {
  await page.request.put("/api/settings", {
    data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 },
  });
  await page.goto("/usage");
  await expect(page.getByRole("heading", { name: /^history$/i })).toBeVisible();
  await expectContrast(page);
  await snap(page, dir, info, "usage-contrast");
});

test("trim feature page contrast meets aa", async ({ page }, info) => {
  await page.request.put("/api/settings", {
    data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 },
  });
  await page.goto("/features/trim");
  await expect(page.getByRole("heading", { name: /^trim$/i })).toBeVisible();
  await expectContrast(page);
  await snap(page, dir, info, "feature-trim-contrast");
});

test("mark-up feature page contrast meets aa", async ({ page }, info) => {
  await page.request.put("/api/settings", {
    data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 },
  });
  await page.goto("/features/mark-up");
  await expect(page.getByRole("heading", { name: /^mark-up$/i })).toBeVisible();
  await expectContrast(page);
  await snap(page, dir, info, "feature-markup-contrast");
});

test("compare feature page contrast meets aa", async ({ page }, info) => {
  await page.request.put("/api/settings", {
    data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 },
  });
  await page.goto("/features/compare");
  await expect(page.getByRole("heading", { name: /^compare$/i })).toBeVisible();
  await expectContrast(page);
  await snap(page, dir, info, "feature-compare-contrast");
});

test("editor contrast meets aa", async ({ page }, info) => {
  await page.request.put("/api/settings", {
    data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 },
  });
  await page.goto("/editor");
  await expect(page.getByRole("main")).toBeVisible();
  await expect(page.getByRole("heading").first()).toBeVisible();
  await expectContrast(page);
  await snap(page, dir, info, "editor-contrast");
});

test("planner contrast meets aa", async ({ page }, info) => {
  await page.request.put("/api/settings", {
    data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 },
  });
  await page.goto("/planner");
  await expect(page.getByRole("heading", { name: /^planner$/i })).toBeVisible();
  await expectContrast(page);
  await snap(page, dir, info, "planner-contrast");
});

test("avatars contrast meets aa", async ({ page }, info) => {
  await page.request.put("/api/settings", {
    data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 },
  });
  await page.goto("/library/avatars");
  await expect(page.getByRole("heading", { name: /^assets$/i })).toBeVisible();
  await expectContrast(page);
  await snap(page, dir, info, "avatars-contrast");
});

test("extensions contrast meets aa", async ({ page }, info) => {
  await page.request.put("/api/settings", {
    data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 },
  });
  await page.goto("/settings/extensions");
  await expect(page.getByRole("heading", { name: /^providers$/i })).toBeVisible();
  await expectContrast(page);
  await snap(page, dir, info, "extensions-contrast");
  for (const section of ["themes", "tools", "connect"]) {
    await page.goto(`/settings/extensions?section=${section}`);
    await expect(page.locator(`[data-extension-section=${section}]`)).toHaveAttribute("aria-selected", "true");
    await expectContrast(page);
  }
});

test("generate contrast meets aa with a style pack selected", async ({ page }, info) => {
  await page.request.put("/api/settings", {
    data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 },
  });
  await page.goto("/generate?mode=style&section=look");
  // Style packs sit in the inspector's Look section, behind "Override for this take".
  await createSection(page, "Look");
  await pickSelect(page, /^look source$/i, /^override for this take$/i);
  await page.getByRole("button", { name: /^cel$/i }).click();
  await expect(page.getByRole("button", { name: /^cel$/i })).toHaveAttribute("aria-pressed", "true");
  await expectContrast(page);
  await snap(page, dir, info, "generate-style-contrast");
});

test("generate contrast meets aa with a camera move selected", async ({ page }, info) => {
  await page.request.put("/api/settings", {
    data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 },
  });
  await page.goto("/generate");
  await createSection(page, "Shot");
  await pickSelect(page, /^camera$/i, /^push in$/i);
  await expect(page.getByRole("combobox", { name: /^camera$/i })).toContainText("Push in");
  await expectContrast(page);
  await snap(page, dir, info, "generate-camera-contrast");
});
