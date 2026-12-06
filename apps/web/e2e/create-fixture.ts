import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { expect, type Page } from "./test";

export function studioClipBytes(cover: string): Buffer {
  const binary = process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg";
  const ffmpeg = ["node_modules", "packages/local/node_modules"].map(folder => resolve(folder, "ffmpeg-static", binary)).find(existsSync) ?? "ffmpeg";
  const encoded = spawnSync(ffmpeg, [
    "-v", "error", "-loop", "1", "-framerate", "24", "-i", cover,
    "-t", "4", "-vf", "scale=640:360", "-pix_fmt", "yuv420p", "-c:v", "libx264",
    "-movflags", "frag_keyframe+empty_moov", "-f", "mp4", "pipe:1",
  ], { timeout: 20_000 });
  expect(encoded.status, encoded.stderr?.toString() || encoded.error?.message).toBe(0);
  return encoded.stdout;
}

/** Real uploaded media with stable take metadata for layout and contrast checks. */
export async function seedCreateTakes(page: Page, includeClip = false) {
  const photo = await page.request.post("/api/uploads", {
    multipart: { file: { name: "guitarist.webp", mimeType: "image/webp", buffer: readFileSync("apps/web/public/styles/realistic.webp") } },
  });
  expect(photo.ok()).toBe(true);
  const picture = await photo.json() as { assetId: string };
  let clip: { assetId: string } | null = null;
  if (includeClip) {
    const upload = await page.request.post("/api/uploads", {
      multipart: { file: { name: "take.mp4", mimeType: "video/mp4", buffer: studioClipBytes("apps/web/public/styles/realistic-3d.webp") } },
    });
    expect(upload.ok()).toBe(true);
    clip = await upload.json() as { assetId: string };
  }
  const takes = Array.from({ length: 6 }, (_, index) => ({
    id: `take_${index}`, kind: clip && index === 1 ? "video" : "image", status: "succeeded",
    displayName: `Take ${6 - index}`,
    payload: { prompt: "A musician waits in a sunlit room.", userText: "A musician waits in a sunlit room.", aspectRatio: "16:9", resolution: "2K", seed: 100 + index },
    result: { assetId: index === 1 && clip ? clip.assetId : picture.assetId },
    createdAt: "2026-11-05T12:00:00Z",
  }));
  await page.route("**/api/jobs?*", route => route.fulfill({ json: { items: takes } }));
}

/** A real fake-provider draft for approval, frozen-input, and quote contracts. */
export async function seedCreateDraft(page: Page) {
  await page.request.put("/api/settings", { data: {
    onboarded: true,
    storage: { kind: "local", localDir: "files" },
    replicateKey: "fake-token",
    falKey: "fake-token",
    autoTagNewItems: false,
    modelRoles: { videoPreview: "replicate:kwaivgi/kling-v4.0", videoFinal: "replicate:kwaivgi/kling-v3-omni-video" },
  } });
  const groupId = `review-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const prompt = `A paper boat crosses a quiet pool. ${groupId}`;
  const started = await page.request.post("/api/jobs", { data: { prompt, groupId, output: "video", durationSec: 4, aspectRatio: "16:9" } });
  expect(started.ok(), await started.text()).toBe(true);
  const { id, payload } = await started.json() as { id: string; payload: { quality: string } };
  expect(payload.quality).toBe("draft");
  await expect.poll(async () => (await (await page.request.get(`/api/jobs/${id}`)).json()).status, { timeout: 60_000 }).toBe("succeeded");
  await page.addInitScript(group => sessionStorage.setItem("riff.session", group), groupId);
  return { id, groupId, prompt };
}
