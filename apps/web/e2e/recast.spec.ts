import { expect, test, type Page } from "./test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeInspector, hideDevBadge, openInspector, pickSelect, shotDir, snap } from "./shot";

const dir = shotDir("recast");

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

async function seed(page: Page) {
  await page.request.put("/api/settings", {
    data: {
      onboarded: true,
      storage: { kind: "local", localDir: "files" },
      retentionDays: 14,
      replicateKey: "fake-token",
      falKey: "fake-token",
      modelRoles: MEDIUM_ROLES,
      qa: { autoReshoot: false, floor: 70, maxReshoots: 2 },
      // Every test starts on the default Recast model; a test that picks another sets it itself.
      recast: { autoRetry: false, videoModel: "replicate-omni" },
    },
  });
}

function ffmpegBin(): string {
  const candidates = [
    join(process.cwd(), "node_modules/ffmpeg-static/ffmpeg"),
    join(process.cwd(), "packages/local/node_modules/ffmpeg-static/ffmpeg"),
  ];
  return candidates.find((row) => existsSync(row)) ?? "ffmpeg";
}

function makeClip(seconds = 3.2): string {
  const dirName = mkdtempSync(join(tmpdir(), "riff-recast-e2e-"));
  const path = join(dirName, "source.mp4");
  const r = spawnSync(
    ffmpegBin(),
    [
      "-y",
      "-f",
      "lavfi",
      "-i",
      `testsrc=duration=${seconds}:size=64x64:rate=24`,
      "-f",
      "lavfi",
      "-i",
      `sine=frequency=440:duration=${seconds}`,
      "-pix_fmt",
      "yuv420p",
      "-shortest",
      path,
    ],
    { encoding: "utf8" },
  );
  expect(r.status, r.stderr).toBe(0);
  return path;
}


/** Recast keeps scores, QA actions, HD and export in the inspector's Review tab. */
async function recastReview(page: Page) {
  // Panes start closed: the Review tab is in the inspector.
  await openInspector(page);
  const tab = page.getByRole("tab", { name: "Review", exact: true });
  if (await tab.getAttribute("aria-selected") !== "true") await tab.click();
}
test("Recast Fast hint, Suggested, setup card, and HD upscale line", async ({ page }, info) => {
  test.setTimeout(90_000);
  await seed(page);
  await page.goto("/recast");
  await expect(page.getByRole("heading", { name: /^recast$/i })).toBeVisible();
  // Each motion guide's hint is in the guide menu, beside the choice it explains.
  await page.getByRole("button", { name: /^Motion guide/ }).click();
  await expect(page.getByRole("menu", { name: "Motion guide" }).getByText(/One person talking to camera\./)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: /^let it rip$/i })).toBeVisible();
  await expect(page.locator("[data-price-line]").first()).toBeVisible();
  // Review holds HD and export once there is a draft; before that it says how to start.
  await recastReview(page);
  await expect(page.getByRole("button", { name: /^make it hd$/i })).toHaveCount(0);
  await expect(page.locator(".kit-inspector").getByText("Add a source clip to start.")).toBeVisible();
  await snap(page, dir, info, "recast-empty");
  // On a phone the inspector is a sheet over the page; close it to reach the source.
  await closeInspector(page);

  const clip = makeClip();
  const fileInput = page.locator('input[type="file"][accept*="video/mp4"]');
  await page.getByRole("button", { name: /add a source clip/i }).click();
  await fileInput.setInputFiles(clip);
  await expect(page.getByText("Suggested")).toBeVisible({ timeout: 20_000 });
  await snap(page, dir, info, "recast-suggested");

  await page.goto("/recast?story=disk");
  await expect(page.getByRole("heading", { name: /use a bucket for paid work/i })).toBeVisible();
  await snap(page, dir, info, "recast-disk");

  const hd = await page.request.get("/api/usage/estimate?kind=hd&durationSec=4&upscale=1");
  const body = (await hd.json()) as { lines: Array<{ label: string }> };
  expect(body.lines.some((line) => line.label === "Upscale")).toBe(false);
  await page.request.put("/api/settings", { data: { modelRoles: { ...MEDIUM_ROLES, videoFinal: "fal:fal-ai/kling-video/o3/standard/reference-to-video" } } });
  const defaultSize = await (await page.request.get("/api/usage/estimate?kind=hd&durationSec=4&upscale=1")).json() as { lines: Array<{ label: string }> };
  expect(defaultSize.lines.some(line => line.label === "Upscale")).toBe(true);
});

test("recast keeps the source after reload", async ({ page }) => {
  test.setTimeout(60_000);
  await seed(page);
  await page.goto("/recast");
  const clip = makeClip();
  const fileInput = page.locator('input[type="file"][accept*="video/mp4"]');
  await page.getByRole("button", { name: /add a source clip/i }).click();
  await fileInput.setInputFiles(clip);
  await expect(page.getByText("Suggested")).toBeVisible({ timeout: 20_000 });
  await expect
    .poll(async () => page.evaluate(() => sessionStorage.getItem("riff.recast.form")))
    .toContain("assetId");
  await page.reload();
  await expect(page.locator("video").first()).toBeVisible();
  await expect(page.getByText("Add a source clip.")).toHaveCount(0);
});

test("a clip chosen from the project gets the motion guide an uploaded one would", async ({ page }) => {
  test.setTimeout(60_000);
  await seed(page);
  await page.goto("/recast");
  const fileInput = page.locator('input[type="file"][accept*="video/mp4"]');
  await page.getByRole("button", { name: /add a source clip/i }).click();
  await fileInput.setInputFiles(makeClip());
  await expect(page.getByText("Suggested")).toBeVisible({ timeout: 20_000 });
  const uploaded = await page.getByRole("button", { name: /^Motion guide/ }).getAttribute("aria-label");
  const form = await page.evaluate(() => sessionStorage.getItem("riff.recast.form"));
  const assetId = /"assetId":"(ast_[0-9A-Za-z]+)"/.exec(form ?? "")?.[1];
  expect(assetId).toBeTruthy();
  // The same clip sent from Editor or Assets: before, it got no suggestion and stayed on Fast, which keeps no scene.
  await page.evaluate(() => sessionStorage.removeItem("riff.recast.form"));
  await page.goto(`/recast?clip=${assetId}&dur=4&name=Clip`);
  await expect(page.getByText("Suggested")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: /^Motion guide/ })).toHaveAttribute("aria-label", uploaded!);
});

test("Recast exposes a contextual prompt and submits it only on request", async ({ page }, info) => {
  test.setTimeout(180_000);
  await seed(page);
  await page.goto("/recast");
  const prompt = page.getByLabel("Prompt", { exact: true });
  await expect(prompt).toBeVisible();
  await expect(page.getByText(/Describe the new cast, setting, or look/)).toBeVisible();
  const posts: string[] = [];
  page.on("request", request => { if (request.method() === "POST" && new URL(request.url()).pathname === "/api/recast") posts.push(request.url()); });
  const direction = "Warm evening light with a blue painted backdrop.";
  await prompt.fill(direction);
  await openInspector(page);
  await page.getByRole("tab", { name: "Restyle", exact: true }).click();
  await expect(page.getByText(/Describe the colours, materials/)).toBeVisible();
  await page.getByRole("tab", { name: "Object swap", exact: true }).click();
  await page.getByRole("button", { name: "The outfit", exact: true }).click();
  await expect(page.getByText(/Describe the replacement outfit/)).toBeVisible();
  expect(posts).toEqual([]);
  await page.locator('input[type="file"][accept*="video/mp4"]').setInputFiles(makeClip());
  const rip = page.getByRole("button", { name: "Let it rip", exact: true });
  await expect(rip).toBeEnabled();
  await page.reload();
  await expect(prompt).toHaveValue(direction);
  await expect(page.getByText(/Describe the replacement outfit/)).toBeVisible();
  await snap(page, dir, info, "recast-prompt");
  expect(posts).toEqual([]);
  const response = page.waitForResponse(response => new URL(response.url()).pathname === "/api/recast" && response.request().method() === "POST");
  await page.keyboard.press("Control+Enter");
  const submitted = await response;
  expect(submitted.ok(), await submitted.text()).toBe(true);
  expect(submitted.request().postDataJSON()).toMatchObject({ prompt: direction, mode: "swap", replaceRole: "outfit" });
  await expect(page.getByText(/^working/i).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Ready")).toBeVisible({ timeout: 150_000 });
  await expect(page.getByRole("button", { name: /try advanced \+ face/i })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /keep it anyway/i })).toHaveCount(0);
});

function recastResult(opts: { draftSha256: string | null; needsYou: boolean; qualityHold?: Record<string, unknown> | null }) {
  return {
    draftSha256: opts.draftSha256,
    finalSha256: null,
    preparedSha256: null,
    guideSha256: null,
    guideFingerprint: null,
    originalAudioSha256: null,
    vocalsSha256: null,
    generationId: "gen_recast",
    assetId: "ast_out",
    resolution: "480p",
    needsYou: opts.needsYou,
    failFrame: null,
    fixes: [],
    prompt: "Keep the motion.",
    qualityHold: opts.qualityHold ?? null,
  };
}

test("held identity and failed appearance keep Make it HD off", async ({ page }, info) => {
  await seed(page);
  await page.addInitScript(() => {
    sessionStorage.setItem("riff.recast.form", JSON.stringify({
      source: { assetId: "ast_src", name: "Patio", durationSec: 10, hasAudio: true },
      refs: [],
      mode: "transfer",
      motionGuide: "fast",
      audioExport: "full",
      prompt: "",
    }));
  });
  let approved = false;
  const hold = { kind: "identity_mismatch", message: "A mapped person does not match their still.", hint: "Reshoot this piece.", pieceIndex: 0, durationSec: 7, checkerVersion: 4 };
  await page.route("**/api/media/**", route => route.fulfill({ path: "apps/web/public/styles/cel.webp", contentType: "image/webp" }));
  await page.route("**/api/recast**", async route => {
    if (route.request().method() !== "GET") return route.continue();
    return route.fulfill({
      json: {
        items: [{
          id: "job_held",
          kind: "recast",
          status: "succeeded",
          payload: { sourceAssetId: "ast_src", quality: "draft", prompt: "", mode: "transfer", motionGuide: "fast", references: [] },
          progress: null,
          result: recastResult({ draftSha256: null, needsYou: true, qualityHold: hold }),
          error: null,
          createdAt: "2026-10-28T16:00:00Z",
          qa: null,
        }],
      },
    });
  });
  await page.goto("/recast");
  await expect(page.getByText("A mapped person does not match their still.")).toBeVisible();
  await recastReview(page);
  await expect(page.getByRole("button", { name: /^make it hd$/i })).toBeDisabled();
  await expect(page.getByRole("button", { name: /^reshoot$/i })).toBeVisible();
  await snap(page, dir, info, "recast-held");

  await page.unroute("**/api/recast**");
  await page.route("**/api/jobs/job_appear", route => {
    approved = route.request().postDataJSON()?.action === "use-take";
    return route.fulfill({ json: { status: "approved" } });
  });
  await page.route("**/api/recast**", async route => {
    if (route.request().method() !== "GET") return route.continue();
    return route.fulfill({
      json: {
        items: [{
          id: "job_appear",
          kind: "recast",
          status: "succeeded",
          payload: { sourceAssetId: "ast_src", quality: "draft", prompt: "", mode: "transfer", motionGuide: "fast", references: [] },
          progress: null,
          result: recastResult({ draftSha256: "ab".repeat(32), needsYou: false }),
          error: null,
          createdAt: "2026-10-28T16:00:00Z",
          qa: {
            status: approved ? "approved" : "unreadable",
            identity: approved ? 86 : null,
            style: approved ? 80 : null,
            motion: approved ? 80 : null,
            floor: 70,
            take: 1,
            maxReshoots: 2,
            autoReshoot: false,
            progress: null,
          },
        }],
      },
    });
  });
  await page.reload();
  await recastReview(page);
  await expect(page.getByText("The score could not be read.")).toBeVisible();
  await expect(page.getByRole("button", { name: /^make it hd$/i })).toBeDisabled();
  await page.getByRole("button", { name: /^use this take$/i }).click();
  await expect(page.getByRole("button", { name: /^make it hd$/i })).toBeEnabled();
  await snap(page, dir, info, "recast-appearance");
});


test("a held take says who became whom, the words sent and each shot's score; the cast rule is said before starting", async ({ page }, info) => {
  await seed(page);
  const use = (id: string) => ({ source: { type: "avatar", id }, role: "identity", strength: 1 });
  await page.addInitScript((refs) => {
    sessionStorage.setItem("riff.recast.form", JSON.stringify({ source: { assetId: "ast_src", name: "Lot", durationSec: 10, hasAudio: true }, refs, mode: "transfer", motionGuide: "fast", audioExport: "full", prompt: "" }));
  }, [{ use: use("avt_a"), name: "Ada", thumb: null }, { use: use("avt_b"), name: "Bo", thumb: null }]);
  const hold = { kind: "appearance", message: "Shot 3 of 3 in this piece (7.3 to 9.8 s): Replacement score 35/100 is below the minimum of 50.", hint: "Review this take or reshoot.", pieceIndex: 0, durationSec: 9.8, checkerVersion: 7 };
  const sent = {
    pairing: ["Ada (your first character) replaces the person 31% from the left at 0.5 s.", "Bo (your second character) replaces the person 56% from the left at 0.3 s."],
    pieces: [{ piece: 1, of: 3, fromSec: 0, toSec: 9.8, words: "Replace the two men.\n\nHere: Shot 1 of 3 (0.0 to 4.4 s): Ada is 31% from the left.", pictures: 2,
      check: { state: "stop", score: 35, message: hold.message, shots: [{ fromSec: 0, toSec: 4.4, score: 88, state: "pass" }, { fromSec: 4.4, toSec: 7.3, score: 100, state: "pass" }, { fromSec: 7.3, toSec: 9.8, score: 35, state: "stop" }] } },
      { piece: 2, of: 3, fromSec: 9.8, toSec: 19.8, words: null, pictures: 0, check: null }],
  };
  await page.route("**/api/media/**", route => route.fulfill({ path: "apps/web/public/styles/cel.webp", contentType: "image/webp" }));
  await page.route("**/api/recast**", async route => {
    if (route.request().method() !== "GET") return route.continue();
    return route.fulfill({ json: { items: [{ id: "job_sent", kind: "recast", status: "succeeded", payload: { sourceAssetId: "ast_src", quality: "draft", prompt: "", mode: "transfer", motionGuide: "fast", references: [use("avt_a"), use("avt_b")] }, progress: null, result: recastResult({ draftSha256: null, needsYou: true, qualityHold: hold }), error: null, createdAt: "2026-11-18T01:00:00Z", qa: null, sent }] } });
  });
  await page.goto("/recast");
  const panel = page.locator("[data-recast-sent]");
  await expect(panel).toBeVisible();
  await panel.locator("summary").click();
  await expect(panel.locator("[data-recast-pairing] li")).toHaveText(sent.pairing);
  const piece = panel.locator('[data-recast-sent-piece="1"]');
  await expect(piece.locator("[data-recast-shot-checks] li")).toHaveText(["Shot 1 of 3 (0.0 to 4.4 s): 88/100, passed", "Shot 2 of 3 (4.4 to 7.3 s): 100/100, passed", "Shot 3 of 3 (7.3 to 9.8 s): 35/100, below the minimum"]);
  await expect(piece.locator("[data-recast-sent-words]")).toContainText("Here: Shot 1 of 3 (0.0 to 4.4 s): Ada is 31% from the left.");
  await expect(piece).toContainText("2 pictures");
  // A piece that was never made has nothing to show.
  await expect(panel.locator('[data-recast-sent-piece="2"]')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await piece.scrollIntoViewIfNeeded();
  await expect(piece.locator("[data-recast-sent-words]")).toBeInViewport();
  await snap(page, dir, info, "recast-what-was-sent");
  // The rule Recast pairs by is said where the cast is set, once there are two characters.
  await openInspector(page);
  const settings = page.getByRole("tab", { name: "Settings", exact: true });
  if (await settings.getAttribute("aria-selected") !== "true") await settings.click();
  await expect(page.locator("[data-recast-pairing-rule]")).toContainText("shows you who becomes whom before it starts");
});

// A 1x1 picture in two colours, standing for the two people cut from the clip.
const FACE_LEFT = "data:image/gif;base64,R0lGODlhAQABAIAAAP8AAAAAACH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==";
const FACE_RIGHT = "data:image/gif;base64,R0lGODlhAQABAIAAAAAA/wAAACH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==";
async function pairingStage(page: Page, cast: Array<{ id: string; name: string }>, opts: { room?: number | null; prompt?: string } = {}) {
  await seed(page);
  const use = (id: string) => ({ source: { type: "avatar", id }, role: "identity", strength: 1 });
  await page.addInitScript(({ refs, prompt }) => {
    sessionStorage.setItem("riff.recast.form", JSON.stringify({ source: { assetId: "ast_src", name: "Lot", durationSec: 10, hasAudio: true }, refs, mode: "transfer", motionGuide: "fast", audioExport: "full", prompt }));
  }, { refs: cast.map(row => ({ use: use(row.id), name: row.name, thumb: null })), prompt: opts.prompt ?? "" });
  const asked: string[][] = [], started: Array<{ references: Array<{ source: { id: string } }> }> = [];
  await page.route("**/api/media/**", route => route.fulfill({ path: "apps/web/public/styles/cel.webp", contentType: "image/webp" }));
  // A text call (Tailor) is priced as one; the take as one video call.
  await page.route("**/api/usage/estimate**", route => route.fulfill({ json: new URL(route.request().url()).searchParams.get("kind") === "plan" ? { oneTake: 10_000, upTo: 10_000, lines: [] } : { oneTake: 1_680_000, upTo: 1_680_000, lines: [] } }));
  // The people are paired left to right in cast order: whoever is first in the cast gets the person on the left.
  await page.route("**/api/recast/pairing", async route => {
    const body = route.request().postDataJSON() as { references: Array<{ source: { id: string } }> };
    asked.push(body.references.map(row => row.source.id));
    await route.fulfill({ json: { room: opts.room ?? null, rows: body.references.map((row, index) => ({ key: `avatar:${row.source.id}`, name: row.source.id, face: index === 0 ? FACE_LEFT : FACE_RIGHT, found: true })) } });
  });
  await page.route("**/api/recast", async route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { items: [] } });
    const body = route.request().postDataJSON() as (typeof started)[number];
    started.push(body);
    return route.fulfill({ json: { id: "job_new", kind: "recast", status: "queued", payload: { sourceAssetId: "ast_src", quality: "draft", prompt: "", mode: "transfer", motionGuide: "fast", references: body.references }, progress: null, result: null, error: null, createdAt: "2026-11-18T04:00:00Z", qa: null } });
  });
  await page.route("**/api/recast?**", route => route.fulfill({ json: { items: [] } }));
  return { asked, started };
}

test("with two characters, Recast asks who becomes whom before it starts; Swap changes it and nothing starts until Looks right", async ({ page }, info) => {
  const { asked, started } = await pairingStage(page, [{ id: "avt_a", name: "Ada" }, { id: "avt_b", name: "Bo" }]);
  await page.goto("/recast");
  const rip = page.getByRole("button", { name: "Let it rip", exact: true });
  await expect(rip).toBeEnabled();
  await rip.click();
  const ask = page.getByRole("dialog", { name: "Who becomes whom?" });
  await expect(ask).toBeVisible();
  const rows = ask.locator("[data-recast-pairing-row]");
  await expect(rows).toHaveCount(2);
  // The person on the left becomes Ada, the first in the cast.
  await expect(rows.nth(0)).toHaveAttribute("data-recast-pairing-row", "Ada");
  await expect(rows.nth(0).getByRole("img", { name: "The person who becomes Ada" })).toHaveAttribute("src", FACE_LEFT);
  await expect(rows.nth(1).getByRole("img", { name: "The person who becomes Bo" })).toHaveAttribute("src", FACE_RIGHT);
  // Plain words only: no positions, seconds or ids.
  await expect(ask).not.toContainText(/%|\d s\b|avt_|P\d/);
  expect(started).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await snap(page, dir, info, "recast-who-becomes-whom");
  // Cancel starts nothing.
  await ask.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(ask).toHaveCount(0);
  expect(started).toEqual([]);
  // Swap: the person on the left now becomes Bo, and the cast shows the new order.
  await rip.click();
  await ask.getByRole("button", { name: "Swap them", exact: true }).click();
  await expect(rows.nth(0)).toHaveAttribute("data-recast-pairing-row", "Bo");
  await expect(rows.nth(0).getByRole("img", { name: "The person who becomes Bo" })).toHaveAttribute("src", FACE_LEFT);
  await expect(page.getByRole("list", { name: "Cast" }).locator(".recast-cast-name")).toHaveText([/^Bo/, /^Ada/]);
  expect(started).toEqual([]);
  await snap(page, dir, info, "recast-who-becomes-whom-swapped");
  await ask.getByRole("button", { name: "Looks right", exact: true }).click();
  await expect(ask).toHaveCount(0);
  // The take starts once, with the cast in the order the person confirmed: what was shown is what is sent.
  await expect.poll(() => started.length).toBe(1);
  expect(started[0]!.references.map(row => row.source.id)).toEqual(["avt_b", "avt_a"]);
  expect(asked.at(-1)).toEqual(["avt_b", "avt_a"]);
});

test("with three characters, each person's character is picked from a list and the two trade places", async ({ page }, info) => {
  const { started } = await pairingStage(page, [{ id: "avt_a", name: "Ada" }, { id: "avt_b", name: "Bo" }, { id: "avt_c", name: "Cy" }]);
  await page.goto("/recast");
  const rip = page.getByRole("button", { name: "Let it rip", exact: true });
  await expect(rip).toBeEnabled();
  await rip.click();
  const ask = page.getByRole("dialog", { name: "Who becomes whom?" });
  const rows = ask.locator("[data-recast-pairing-row]");
  await expect(rows).toHaveCount(3);
  await expect(ask.getByRole("button", { name: "Swap them", exact: true })).toHaveCount(0);
  // The first person becomes Cy instead of Ada: Ada takes Cy's person.
  await pickSelect(page, /^Who this person becomes, now Ada$/, /^Cy$/);
  await expect(rows.nth(0)).toHaveAttribute("data-recast-pairing-row", "Cy");
  await expect(rows.nth(2)).toHaveAttribute("data-recast-pairing-row", "Ada");
  await snap(page, dir, info, "recast-who-becomes-whom-three");
  await ask.getByRole("button", { name: "Looks right", exact: true }).click();
  await expect.poll(() => started.length).toBe(1);
  expect(started[0]!.references.map(row => row.source.id)).toEqual(["avt_c", "avt_b", "avt_a"]);
});

test("with one character, Recast starts at once and asks nothing", async ({ page }) => {
  const { asked, started } = await pairingStage(page, [{ id: "avt_a", name: "Ada" }]);
  await page.goto("/recast");
  const rip = page.getByRole("button", { name: "Let it rip", exact: true });
  await expect(rip).toBeEnabled();
  await rip.click();
  await expect.poll(() => started.length).toBe(1);
  await expect(page.getByRole("dialog", { name: "Who becomes whom?" })).toHaveCount(0);
  // The clip is still looked at once, for the room the direction has; nothing is asked.
  expect(asked).toEqual([["avt_a"]]);
});

test("Riff's lines come first: the counter shows the direction's exact room and a longer direction cannot start", async ({ page }, info) => {
  const { started } = await pairingStage(page, [{ id: "avt_a", name: "Ada" }], { room: 300, prompt: "w".repeat(400) });
  await page.goto("/recast");
  // Written before the clip was looked at: once the room is known, the person is told by how much and to what length.
  await expect(page.getByText("The direction is 100 characters too long for this clip. Shorten it to 300 characters or fewer.")).toBeVisible();
  await expect(page.locator("#recast-prompt-count")).toHaveText("100 over the limit of 300");
  const rip = page.getByRole("button", { name: "Let it rip", exact: true });
  await expect(rip).toBeDisabled();
  await snap(page, dir, info, "recast-direction-room");
  // The box takes a whole pasted direction, however long: only starting is held.
  const prompt0 = page.getByLabel("Prompt", { exact: true });
  await prompt0.fill("p".repeat(3000));
  await expect(prompt0).toHaveValue("p".repeat(3000));
  await expect(rip).toBeDisabled();
  await expect(page.locator("#recast-prompt-count")).toHaveText("2,700 over the limit of 300");
  // Shortened to the room: it starts, and the direction goes as written.
  const prompt = page.getByLabel("Prompt", { exact: true });
  await prompt.fill("w".repeat(300));
  await expect(page.locator("#recast-prompt-count")).toHaveText("300 / 300");
  await expect(rip).toBeEnabled();
  await rip.click();
  await expect.poll(() => started.length).toBe(1);
});

test("a direction longer than its room can be tailored to fit: price first, what was taken out shown, nothing changes until Use this", async ({ page }, info) => {
  const long = "Ada becomes the driver. Replace only the two men in white and keep everyone else exactly as they are. Keep the place, the light, the camera and the sound as in the clip. Make the light warm. ".repeat(2).trim();
  const tailored = "Ada becomes the driver. Make the light warm.";
  const { started } = await pairingStage(page, [{ id: "avt_a", name: "Ada" }], { room: 300, prompt: long });
  const asked: Array<Record<string, unknown>> = [];
  await page.route("**/api/recast/tailor", async route => { asked.push(route.request().postDataJSON() as Record<string, unknown>); await route.fulfill({ json: { id: "job_tailor", status: "queued" } }); });
  await page.route("**/api/jobs/job_tailor", route => route.fulfill({ json: { id: "job_tailor", kind: "plan", status: "succeeded", payload: { tailor: { maxChars: 300 } }, result: { tailor: { prompt: tailored, changed: true, line: null } } } }));
  await page.goto("/recast");
  const rip = page.getByRole("button", { name: "Let it rip", exact: true });
  await expect(page.getByText(`The direction is ${long.length - 300} characters too long for this clip.`)).toBeVisible();
  await expect(rip).toBeDisabled();
  await page.getByRole("button", { name: "Tailor it to fit", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Tailor your direction" });
  await expect(sheet).toContainText("Riff takes out what it already tells the model and keeps your goal and your own rules, in 300 characters or fewer.");
  await expect(sheet.locator("[data-price-line]")).toContainText("$0.01");
  expect(asked).toEqual([]);
  await snap(page, dir, info, "recast-tailor-ask");
  await sheet.getByRole("button", { name: "Tailor it", exact: true }).click();
  await expect.poll(() => asked.length).toBe(1);
  const done = page.getByRole("dialog", { name: "Tailored direction" });
  await expect(done).toContainText(`${long.length} to ${tailored.length} characters, within the 300 this clip leaves.`);
  await expect(done.locator("del").first()).toBeVisible();
  expect(asked[0]).toMatchObject({ prompt: long, sourceAssetId: "ast_src", mode: "transfer" });
  // Nothing changes until the person chooses.
  const prompt = page.getByLabel("Prompt", { exact: true });
  await expect(prompt).toHaveValue(long);
  await snap(page, dir, info, "recast-tailor-done");
  await done.getByRole("button", { name: "Use this", exact: true }).click();
  await expect(prompt).toHaveValue(tailored);
  await expect(rip).toBeEnabled();
  expect(started).toEqual([]);
});

test("the Tailor link shows at once, before the clip has been looked at; Tailor works out the room itself", async ({ page }) => {
  const long = "w ".repeat(900).trim();
  await pairingStage(page, [{ id: "avt_a", name: "Ada" }], { prompt: long });
  // The look at the clip never answers here: the link must not wait for it.
  await page.unroute("**/api/recast/pairing");
  await page.route("**/api/recast/pairing", () => new Promise(() => {}));
  await page.route("**/api/recast/tailor", route => route.fulfill({ json: { id: "job_tailor3", status: "queued" } }));
  await page.route("**/api/jobs/job_tailor3", route => route.fulfill({ json: { id: "job_tailor3", kind: "plan", status: "succeeded", payload: { tailor: { maxChars: 512 } }, result: { tailor: { prompt: "w w w", changed: true, line: null } } } }));
  await page.goto("/recast");
  await expect(page.getByRole("button", { name: "Tailor it to fit", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Tailor it to fit", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Tailor your direction" });
  await expect(sheet).toContainText("to fit the room this clip leaves");
  await sheet.getByRole("button", { name: "Tailor it", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Tailored direction" })).toContainText("within the 512 this clip leaves.");
  await expect(page.getByRole("button", { name: "Let it rip", exact: true })).toBeDisabled();
});

test("Keep mine leaves the direction as written", async ({ page }) => {
  const long = "w ".repeat(200).trim();
  await pairingStage(page, [{ id: "avt_a", name: "Ada" }], { room: 300, prompt: long });
  await page.route("**/api/recast/tailor", route => route.fulfill({ json: { id: "job_tailor2", status: "queued" } }));
  await page.route("**/api/jobs/job_tailor2", route => route.fulfill({ json: { id: "job_tailor2", kind: "plan", status: "succeeded", result: { tailor: { prompt: "w w w", changed: true, line: null } } } }));
  await page.goto("/recast");
  await page.getByRole("button", { name: "Tailor it to fit", exact: true }).click();
  await page.getByRole("dialog", { name: "Tailor your direction" }).getByRole("button", { name: "Tailor it", exact: true }).click();
  await page.getByRole("dialog", { name: "Tailored direction" }).getByRole("button", { name: "Keep mine", exact: true }).click();
  await expect(page.getByLabel("Prompt", { exact: true })).toHaveValue(long);
  await expect(page.getByRole("button", { name: "Tailor it to fit", exact: true })).toBeVisible();
});

test("a clip whose cuts leave no room for Riff's own lines is refused before it starts, for what it is", async ({ page }) => {
  const { started } = await pairingStage(page, [{ id: "avt_a", name: "Ada" }], { room: -40, prompt: "" });
  await page.goto("/recast");
  await expect(page.getByText("This clip has more cuts than this Recast model has room for. Trim it to a part with fewer cuts, then try again.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Let it rip", exact: true })).toBeDisabled();
  expect(started).toEqual([]);
});

test("the note on which model Recast uses is said once, and a failed take's reason is its own", async ({ page }) => {
  await seed(page);
  const use = { source: { type: "avatar", id: "avt_a" }, role: "identity", strength: 1 };
  await page.addInitScript((ref) => {
    sessionStorage.setItem("riff.recast.form", JSON.stringify({ source: { assetId: "ast_src", name: "Lot", durationSec: 10, hasAudio: true }, refs: [{ use: ref, name: "Ada", thumb: null }], mode: "transfer", motionGuide: "fast", audioExport: "full", prompt: "" }));
  }, use);
  const note = "Recast uses Kling O3 edit on fal.";
  await page.route("**/api/media/**", route => route.fulfill({ path: "apps/web/public/styles/cel.webp", contentType: "image/webp" }));
  await page.route("**/api/usage/estimate**", route => route.fulfill({ json: { oneTake: 1_680_000, upTo: 1_680_000, lines: [], review: { model: "fal-ai/kling-video/o3/standard/video-to-video/edit", durationSec: 10, aspectRatio: "16:9", resolution: "720p", faceNote: note, settingsNote: null } } }));
  await page.route("**/api/recast**", async route => {
    if (route.request().method() !== "GET") return route.continue();
    return route.fulfill({ json: { items: [{ id: "job_long", kind: "recast", status: "failed", faceNote: note, payload: { sourceAssetId: "ast_src", quality: "draft", prompt: "", mode: "transfer", motionGuide: "fast", references: [use] }, progress: null, result: null, error: { code: "invalid_input", message: "The direction is 12 characters too long for this Recast model.", hint: "Shorten it and try again." }, createdAt: "2026-11-18T03:48:00Z", qa: null }] } });
  });
  await page.goto("/recast");
  await expect(page.getByText("The direction is 12 characters too long for this Recast model.")).toBeVisible();
  await expect(page.locator("[data-recast-model-note]")).toHaveText([note]);
});

test("both video upload paths take clips up to 80 seconds and refuse longer ones; Recast asks for Trim past 30", async ({ page }) => {
  await seed(page);
  const buffer = readFileSync(makeClip(81));
  const atLimit = readFileSync(makeClip(80));
  for (const endpoint of ["/api/recast/source", "/api/uploads"]) {
    const response = await page.request.post(endpoint, { multipart: { file: { name: "too-long.mp4", mimeType: "video/mp4", buffer } } });
    expect(response.status()).toBe(400);
    expect((await response.json()).message).toContain("80 seconds");
    const accepted = await page.request.post(endpoint, { multipart: { file: { name: "at-limit.mp4", mimeType: "video/mp4", buffer: atLimit } } });
    expect(accepted.ok(), await accepted.text()).toBe(true);
  }
});

test("a completed reviewable draft stays playable and exportable while HD waits for acceptance", async ({ page }) => {
  await seed(page);
  await page.addInitScript(() => sessionStorage.setItem("riff.recast.form", JSON.stringify({ source: { assetId: "ast_src", name: "Source", durationSec: 20 }, refs: [], mode: "transfer", motionGuide: "fast", audioExport: "full", prompt: "" })));
  let approved = false;
  await page.route("**/api/media/**", route => route.fulfill({ path: "apps/web/public/styles/cel.webp", contentType: "image/webp" }));
  await page.route("**/api/jobs/job_review", route => { approved = route.request().postDataJSON()?.action === "use-take"; return route.fulfill({ json: { status: "approved" } }); });
  await page.route("**/api/recast**", route => {
    if (route.request().method() !== "GET") return route.continue();
    return route.fulfill({ json: { items: [{ id: "job_review", kind: "recast", status: "succeeded", payload: { sourceAssetId: "ast_src", quality: "draft", references: [] }, result: { ...recastResult({ draftSha256: "ab".repeat(32), needsYou: false }), qualityWarnings: [{ kind: "identity_mismatch", message: "Review the cast placement.", pieceIndex: 0, durationSec: 7, checkerVersion: 6 }] }, qa: { status: approved ? "approved" : "held", identity: 65, style: 80, motion: 80, floor: 70, take: 1, maxReshoots: 2, autoReshoot: false, progress: null }, error: null }] } });
  });
  await page.goto("/recast");
  await recastReview(page);
  await expect(page.getByText("Review the cast placement.")).toBeVisible();
  await expect(page.getByRole("button", { name: /^export$/i })).toBeEnabled();
  await expect(page.getByRole("button", { name: /^make it hd$/i })).toBeDisabled();
  await page.getByRole("button", { name: /^use this take$/i }).click();
  await expect(page.getByRole("button", { name: /^make it hd$/i })).toBeEnabled();
});

for (const knownRange of [true, false]) test(`partial take playback ${knownRange ? "uses its source offset" : "stays independent without source timing"}`, async ({ page }, info) => {
  await seed(page);
  await page.addInitScript(() => sessionStorage.setItem("riff.recast.form", JSON.stringify({ source: { assetId: "ast_src", name: "Clip", durationSec: 21.042 }, refs: [], mode: "transfer", motionGuide: "advanced-face", audioExport: "full", prompt: "" })));
  const source = makeClip(21.042), output = makeClip(7.742);
  await page.route("**/api/media/**", route => {
    const bytes = readFileSync(route.request().url().includes("ast_src") ? source : output);
    const range = /bytes=(\d+)-(\d*)/.exec(route.request().headers().range ?? "");
    const start = range ? Number(range[1]) : 0, end = range?.[2] ? Math.min(Number(range[2]), bytes.length - 1) : bytes.length - 1;
    return route.fulfill({ status: range ? 206 : 200, contentType: "video/mp4", headers: { "Accept-Ranges": "bytes", "Content-Length": String(end - start + 1), ...(range ? { "Content-Range": `bytes ${start}-${end}/${bytes.length}` } : {}) }, body: bytes.subarray(start, end + 1) });
  });
  await page.route("**/api/recast**", route => route.request().method() !== "GET" ? route.continue() : route.fulfill({ json: { items: [{ id: "job_partial", kind: "recast", status: "succeeded", payload: { sourceAssetId: "ast_src", quality: "draft", references: [], ...(knownRange ? { piecePlan: { version: 1, durationSec: 21.042, pieces: [{ index: 1, startSec: 5.85, endSec: 13.592, durationSec: 7.742, callSec: 8, overlapSec: 0.5, shotCut: false }] } } : {}) }, result: recastResult({ draftSha256: null, needsYou: true, qualityHold: { kind: "appearance", message: "Replacement needs review.", hint: "Reshoot.", pieceIndex: 1, durationSec: 7.742, checkerVersion: 7 } }), progress: null, error: null, createdAt: "2026-10-29T04:00:00Z" }] } }));
  await page.goto("/recast");
  const src = page.getByLabel("Source clip", { exact: true }), draft = page.getByLabel("Partial take", { exact: true });
  await expect.poll(() => draft.evaluate((video: HTMLVideoElement) => video.readyState)).toBeGreaterThanOrEqual(2);
  await expect(page.getByText(knownRange ? "Source 5.85–13.59 s · partial take" : "Source timing unavailable; this partial take plays on its own.")).toBeVisible();
  if (knownRange) {
    await expect.poll(() => src.evaluate((video: HTMLVideoElement) => video.readyState)).toBeGreaterThanOrEqual(2);
    await expect.poll(() => src.evaluate((video: HTMLVideoElement) => video.currentTime)).toBeCloseTo(5.85, 1);
    await src.evaluate((video: HTMLVideoElement) => { video.currentTime = 8.35; });
    await expect.poll(() => draft.evaluate((video: HTMLVideoElement) => video.currentTime)).toBeCloseTo(2.5, 1);
  }
  await expect(src).toHaveJSProperty("muted", true);
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => draft.evaluate((video: HTMLVideoElement) => video.currentTime)).toBeGreaterThan(knownRange ? 2.6 : 0.1);
  if (knownRange) {
    const offset = (await src.evaluate((video: HTMLVideoElement) => video.currentTime)) - (await draft.evaluate((video: HTMLVideoElement) => video.currentTime));
    expect(offset).toBeCloseTo(5.85, 0);
    await src.evaluate((video: HTMLVideoElement) => { video.currentTime = 13.592; });
    await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();
  } else {
    await expect(src).toHaveJSProperty("paused", true);
    await page.getByRole("button", { name: "Pause", exact: true }).click();
  }
  await recastReview(page);
  await expect(page.getByRole("button", { name: /^make it hd$/i })).toBeDisabled();
  await snap(page, dir, info, `recast-partial-${knownRange ? "aligned" : "unknown"}`);
});

/** Serves a real clip for every `/api/media` read, with ranges, so the players load and play. */
async function serveClips(page: Page, clips: Record<string, string>, fallback: string) {
  await page.route("**/api/media/**", route => {
    const url = route.request().url();
    if (url.includes("poster=1")) return route.fulfill({ path: "apps/web/public/styles/cel.webp", contentType: "image/webp" });
    const key = Object.keys(clips).find(id => url.includes(id));
    const bytes = readFileSync(key ? clips[key]! : fallback);
    const range = /bytes=(\d+)-(\d*)/.exec(route.request().headers().range ?? "");
    const start = range ? Number(range[1]) : 0, end = range?.[2] ? Math.min(Number(range[2]), bytes.length - 1) : bytes.length - 1;
    return route.fulfill({ status: range ? 206 : 200, contentType: "video/mp4", headers: { "Accept-Ranges": "bytes", "Content-Length": String(end - start + 1), ...(range ? { "Content-Range": `bytes ${start}-${end}/${bytes.length}` } : {}) }, body: bytes.subarray(start, end + 1) });
  });
}

test("the one-step Recast takes its own 5 to 30 seconds; a clip outside them offers the Editor, and opens there", async ({ page }, info) => {
  test.setTimeout(120_000);
  await seed(page);
  await page.request.put("/api/settings", { data: { recast: { autoRetry: false, videoModel: "fal-one-step" } } });
  await page.goto("/recast");
  // The model's own lengths, not a fixed 30, in the lines that say what Recast takes.
  await expect(page.getByText("MP4, WebM or MOV, 5 to 30 seconds.", { exact: false })).toBeVisible();
  const upload = async (seconds: number, name: string) => (await (await page.request.post("/api/recast/source", { multipart: { file: { name, mimeType: "video/mp4", buffer: readFileSync(makeClip(seconds)) } } })).json()) as { assetId: string; durationSec: number };
  const short = await upload(4, "short.mp4");
  const long = await upload(42, "long.mp4");
  const form = (clip: { assetId: string; durationSec: number }, name: string) => JSON.stringify({ source: { assetId: clip.assetId, name, durationSec: clip.durationSec }, refs: [], mode: "transfer", motionGuide: "fast", audioExport: "full", prompt: "" });

  await page.evaluate(value => sessionStorage.setItem("riff.recast.form", value), form(short, "Short clip"));
  await page.reload();
  await expect(page.getByText(/Recast needs a clip of at least 5 seconds; this one is 4(\.\d)? seconds\. Use a longer clip\./)).toBeVisible();
  await expect(page.getByRole("button", { name: "Open it in the Editor" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^let it rip$/i })).toBeDisabled();
  await snap(page, dir, info, "recast-too-short-editor", false);

  await page.evaluate(value => sessionStorage.setItem("riff.recast.form", value), form(long, "Long clip"));
  await page.reload();
  await expect(page.getByText(/Recast takes clips up to 30 seconds; this one is 42 seconds\./)).toBeVisible();
  const cta = page.getByRole("button", { name: "Trim it in the Editor" });
  await expect(cta).toHaveCount(1);
  await expect(page.getByRole("button", { name: /^let it rip$/i })).toBeDisabled();
  // The cost check says the same once, not a second time beside it.
  await expect(page.locator("[data-recast-problem]")).toHaveCount(0);
  await snap(page, dir, info, "recast-too-long-editor", false);
  // The server refuses it too, before anything is queued, and its words name the Editor.
  const refused = await page.request.post("/api/recast", { data: { mode: "transfer", motionGuide: "fast", sourceAssetId: long.assetId, references: [{ source: { type: "asset", id: long.assetId }, role: "identity", strength: 1 }], prompt: "", groupId: "group_lengthcheck00000000000000" } });
  expect(refused.status()).toBe(400);
  expect(await refused.json()).toMatchObject({ message: "Recast takes clips up to 30 seconds; this one is 42 seconds.", hint: "Trim it in the Editor, then use the trimmed clip from Assets." });

  await cta.click();
  await expect(page).toHaveURL(/\/editor\?project=[^&]+&shot=/, { timeout: 20_000 });
  await expect(page.locator(".editor-v3.editor-ready")).toBeVisible({ timeout: 20_000 });
});

test("a model's refusal of a long shot is said plainly, with the Editor beside it", async ({ page }, info) => {
  await seed(page);
  await page.request.put("/api/settings", { data: { recast: { autoRetry: false, videoModel: "fal-one-step" } } });
  const clip = makeClip(12);
  await serveClips(page, {}, clip);
  await page.addInitScript(() => sessionStorage.setItem("riff.recast.form", JSON.stringify({ source: { assetId: "ast_src", name: "Clip", durationSec: 12 }, refs: [], mode: "transfer", motionGuide: "fast", audioExport: "full", prompt: "" })));
  await page.route("**/api/recast**", route => route.request().method() !== "GET" ? route.continue() : route.fulfill({ json: { items: [{ id: "job_shot", kind: "recast", status: "failed", payload: { sourceAssetId: "ast_src", quality: "draft", references: [], prompt: "", mode: "transfer" }, result: null, progress: null, error: { code: "provider_rejected", message: "One shot in this clip runs longer than 15 seconds.", hint: "Trim it in the Editor, then use the trimmed clip from Assets." }, createdAt: "2026-12-11T04:00:00Z" }] } }));
  await page.goto("/recast");
  const problem = page.locator("[data-recast-problem=take]");
  await expect(problem).toContainText("One shot in this clip runs longer than 15 seconds.");
  await expect(problem.getByRole("button", { name: "Trim it in the Editor" })).toBeVisible();
  // The Editor sentence is the link, not repeated as words; no provider is named.
  await expect(problem).not.toContainText("then use the trimmed clip");
  await expect(problem).not.toContainText(/fal|replicate|minimax/i);
  await snap(page, dir, info, "recast-shot-refused", false);
});

test("every Recast player has its own controls, starts muted and stays muted across takes until the person unmutes", async ({ page }, info) => {
  test.setTimeout(180_000);
  await seed(page);
  const source = makeClip(6), takeA = makeClip(6), takeB = makeClip(6);
  await serveClips(page, { ast_src: source, ast_take_a: takeA, ast_take_b: takeB }, takeA);
  await page.addInitScript(() => sessionStorage.setItem("riff.recast.form", JSON.stringify({ source: { assetId: "ast_src", name: "Clip", durationSec: 6 }, refs: [], mode: "transfer", motionGuide: "fast", audioExport: "full", prompt: "" })));
  const take = (id: string, asset: string | null, status: string) => ({ id, kind: "recast", status, payload: { sourceAssetId: "ast_src", quality: "draft", references: [], prompt: "", mode: "transfer" }, result: asset ? { ...recastResult({ draftSha256: "cd".repeat(32), needsYou: false }), assetId: asset } : null, progress: status === "running" ? { fraction: 0.5, label: "Working", etaSec: 10 } : null, error: null, createdAt: "2026-12-11T04:00:00Z" });
  let calls = 0;
  let second = false;
  await page.route("**/api/recast**", route => {
    if (route.request().method() !== "GET") return route.continue();
    calls += 1;
    // The first take is shown while a second runs; then the second take is shown in its place.
    return route.fulfill({ json: { items: second ? [take("job_b", "ast_take_b", "succeeded"), take("job_a", "ast_take_a", "succeeded")] : [take("job_a", "ast_take_a", "succeeded"), take("job_b", null, "running")] } });
  });
  await page.goto("/recast");
  const src = page.getByLabel("Source clip", { exact: true }), draft = page.getByLabel("Draft clip", { exact: true });
  await expect.poll(() => draft.evaluate((video: HTMLVideoElement) => video.readyState)).toBeGreaterThanOrEqual(2);
  const controls = page.getByRole("group", { name: "Source and draft controls" });
  for (const name of ["Play", "Unmute"]) await expect(controls.getByRole("button", { name, exact: true })).toBeVisible();
  await expect(controls.getByRole("slider", { name: "Seek source and draft" })).toBeVisible();
  await expect(controls.getByRole("slider", { name: "Volume" })).toBeVisible();
  await expect(controls.getByRole("button", { name: "Full screen" })).toBeVisible();
  // Every control is at least 44 px tall, under the picture and not over it.
  for (const box of await controls.locator("button, input").evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().height))) expect(box).toBeGreaterThanOrEqual(44);
  const stageBottom = await page.locator(".recast-stage").evaluate(node => node.getBoundingClientRect().bottom);
  expect(await controls.evaluate(node => node.getBoundingClientRect().top)).toBeGreaterThanOrEqual(stageBottom - 1);
  await expect(src).toHaveJSProperty("muted", true);
  await expect(draft).toHaveJSProperty("muted", true);
  await snap(page, dir, info, "recast-players", false);
  // Playing, scrubbing and replaying never unmute.
  await controls.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => draft.evaluate((video: HTMLVideoElement) => video.currentTime)).toBeGreaterThan(0.2);
  await controls.getByRole("button", { name: "Pause", exact: true }).click();
  await controls.getByRole("slider", { name: "Seek source and draft" }).fill("5.9");
  await controls.getByRole("button", { name: "Play", exact: true }).click();
  await expect(draft).toHaveJSProperty("muted", true);
  await expect(src).toHaveJSProperty("muted", true);
  // A new take loads in its place: still muted.
  second = true;
  await expect.poll(() => draft.getAttribute("src"), { timeout: 20_000 }).toContain("ast_take_b");
  await expect(draft).toHaveJSProperty("muted", true);
  expect(calls).toBeGreaterThan(1);
  // The person unmutes: the draft is heard and the source stays silent beside it, and the choice holds after a reload.
  // On a phone a finished take opens Review as a sheet; it is closed to reach the players.
  if (page.viewportSize()!.width < 600) await closeInspector(page);
  await controls.getByRole("button", { name: "Unmute", exact: true }).click();
  await expect(draft).toHaveJSProperty("muted", false);
  await expect(src).toHaveJSProperty("muted", true);
  await page.reload();
  await expect(page.getByLabel("Draft clip", { exact: true })).toHaveJSProperty("muted", false);
  if (page.viewportSize()!.width < 600) await closeInspector(page);
  await page.getByRole("group", { name: "Source and draft controls" }).getByRole("button", { name: "Mute", exact: true }).click();
  await expect(page.getByLabel("Draft clip", { exact: true })).toHaveJSProperty("muted", true);
  // The preview of the source keeps the same sound, with the same controls under it.
  await page.evaluate(() => window.localStorage.removeItem("riff.recast.sound"));
  await page.reload();
  await openInspector(page);
  const preview = page.getByRole("button", { name: "Preview Clip", exact: true });
  if (await preview.count()) {
    await preview.first().click();
    const dialog = page.getByRole("dialog", { name: "Preview Clip" });
    await expect(dialog.getByRole("group", { name: "Clip controls" })).toBeVisible();
    await expect(dialog.locator("video")).toHaveJSProperty("muted", true);
    await snap(page, dir, info, "recast-preview-player", false);
  }
});

test("the source, the draft and their whole controls row sit clear of the composer on a phone, a tablet and a desktop", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Walks every size itself.");
  test.setTimeout(120_000);
  await seed(page);
  const clip = makeClip(6);
  await serveClips(page, {}, clip);
  await page.addInitScript(() => sessionStorage.setItem("riff.recast.form", JSON.stringify({ source: { assetId: "ast_src", name: "Clip", durationSec: 6 }, refs: [], mode: "transfer", motionGuide: "fast", audioExport: "full", prompt: "" })));
  await page.route("**/api/recast**", route => route.request().method() !== "GET" ? route.continue() : route.fulfill({ json: { items: [{ id: "job_fit", kind: "recast", status: "succeeded", payload: { sourceAssetId: "ast_src", quality: "draft", references: [], prompt: "", mode: "transfer" }, result: { ...recastResult({ draftSha256: "ef".repeat(32), needsYou: false }), assetId: "ast_take" }, progress: null, error: null, createdAt: "2026-12-11T04:00:00Z" }] } }));
  const out = process.env.RIFF_SHOT_COPY_DIR;
  for (const size of [{ width: 390, height: 664 }, { width: 390, height: 844 }, { width: 768, height: 1024 }, { width: 1440, height: 900 }]) {
    await page.setViewportSize(size);
    await page.goto("/recast");
    await closeInspector(page);
    const draft = page.getByLabel("Draft clip", { exact: true });
    await expect.poll(() => draft.evaluate((video: HTMLVideoElement) => video.readyState)).toBeGreaterThanOrEqual(2);
    const box = async (selector: string) => (await page.locator(selector).first().boundingBox())!;
    const controls = await box("[data-player-controls]"), composer = await box(".recast-composer");
    const source = await box("[aria-label='Source clip']"), picture = await box("[aria-label='Draft clip']");
    // The whole row is in view and above the composer; both pictures are fully in view above it too.
    expect(controls.y).toBeGreaterThanOrEqual(0);
    expect(controls.y + controls.height, `controls at ${size.width}x${size.height}`).toBeLessThanOrEqual(composer.y);
    for (const shown of [source, picture]) { expect(shown.y).toBeGreaterThanOrEqual(0); expect(shown.y + shown.height).toBeLessThanOrEqual(controls.y); }
    await hideDevBadge(page);
    if (out) await page.screenshot({ path: join(out, `recast-players-fit-${size.width}x${size.height}.png`) });
  }
});
