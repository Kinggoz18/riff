import { expect, test } from "./test";
import { plannerSetup, plannerState, seedPlan } from "./planner-fixture";
import { generationOptions, shotDir, snap } from "./shot";
const dir = shotDir("stitch");
test.setTimeout(90_000);
test("joining waits for its clips and never adds a competing canvas button", async ({ page }, info) => {
  await plannerSetup(page); await seedPlan(page); await page.goto("/planner?view=watch"); await expect(page.getByRole("button", { name: /join draft clips/i })).toHaveCount(0); await expect(page.getByRole("button", { name: /^Let it rip/ })).toContainText("Make pictures"); const response = await page.request.post("/api/planner", { data: { action: "stitch", groupId: "missing-cut" } }); expect(response.ok()).toBe(false); expect(await response.text()).toMatch(/shot 1.*no clip/i); const current = await plannerState(page); const ids = current.shots.map((shot: { id: string }) => shot.id); expect(current.jobs.filter((j: { kind: string; payload: { shotIds?: string[] } }) => j.kind === "stitch" && j.payload.shotIds?.join("|") === ids.join("|"))).toHaveLength(0); await expect(page.locator(".btn-primary")).toHaveCount(1); await snap(page, dir, info, "missing");
});
test("make it HD shows its price and waits for a draft cut", async ({ page }, info) => {
  await plannerSetup(page); await seedPlan(page); await page.goto("/planner?view=watch"); await generationOptions(page, /^HD clips$/i); await expect(page.getByRole("button", { name: /^Let it rip/ })).toBeDisabled(); await expect(page.getByRole("button", { name: /^Let it rip/ })).toHaveAttribute("title", "Join the cut first. Then make it HD."); await expect(page.locator("[data-waits-for]")).toHaveText("Join the cut first. Then make it HD."); await expect(page.locator("[data-price-line]").first()).toContainText(/~\$|No price listed/); await snap(page, dir, info, "hd");
});
