import { exportEditor } from "./shot";
import { expect, test } from "./test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SequenceEdit } from "@riff/core";

function ffmpegBin() {
  return [join(process.cwd(), "node_modules/ffmpeg-static/ffmpeg"), join(process.cwd(), "packages/local/node_modules/ffmpeg-static/ffmpeg")].find(path => existsSync(path)) ?? "ffmpeg";
}

test("owned instance edits persist independently and export without model jobs", async ({ page }) => {
  test.setTimeout(120_000);
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, replicateKey: "fake-token", falKey: "fake-token", autoTagNewItems: false } });
  await page.request.post("/api/planner", { data: { action: "reset" } });
  const before = await (await page.request.get("/api/jobs?limit=200")).json();
  const known = new Set((before.items ?? []).map((job: { id: string }) => job.id));
  const folder = mkdtempSync(join(tmpdir(), "riff-sequence-e2e-")); mkdirSync(folder, { recursive: true });
  try {
    for (const [index, color] of ["red", "green", "blue"].entries()) {
      const file = join(folder, `source-${index}.mp4`);
      const made = spawnSync(ffmpegBin(), ["-y", "-f", "lavfi", "-i", `color=c=${color}:d=3.2:s=64x64:r=25`, "-f", "lavfi", "-i", "sine=frequency=440:duration=3.2", "-pix_fmt", "yuv420p", "-shortest", file], { encoding: "utf8", timeout: 20_000 });
      expect(made.status, made.stderr).toBe(0);
      const upload = await page.request.post("/api/uploads", { multipart: { file: { name: `Source ${index}.mp4`, mimeType: "video/mp4", buffer: readFileSync(file) } } });
      expect(upload.ok(), await upload.text()).toBe(true);
      const { assetId } = await upload.json();
      const added = await page.request.post("/api/editor", { data: { action: "add-clip", assetId } });
      expect(added.ok(), await added.text()).toBe(true);
    }
    let edit = await (await page.request.get("/api/editor")).json();
    const projectId = edit.project.id;
    const originals = edit.shots.map((shot: { id: string; assetId: string }) => ({ id: shot.id, assetId: shot.assetId }));
    expect(originals).toHaveLength(3);
    async function change(operation: SequenceEdit, expectedRevision = edit.sequenceRevision) {
      const response = await page.request.post("/api/editor", { data: { action: "sequence-edit", projectId, expectedRevision, edit: operation } });
      expect(response.ok(), await response.text()).toBe(true);
      edit = await (await page.request.get(`/api/editor?project=${projectId}`)).json();
    }
    await change({ action: "remove", clipId: originals[1].id });
    await change({ action: "split", clipId: originals[0].id, newId: "tail", atMs: 1000 });
    await change({ action: "duplicate", clipId: "tail", newId: "copy" });
    await change({ action: "trim", clipId: "copy", trimInMs: 1500, trimOutMs: 2500 });
    await change({ action: "move", clipId: originals[2].id, toIndex: 0 });
    await change({ action: "undo" }); await change({ action: "redo" });
    const stale = await page.request.post("/api/editor", { data: { action: "sequence-edit", projectId, expectedRevision: 0, edit: { action: "remove", clipId: originals[0].id } } });
    expect(stale.status(), await stale.text()).toBe(409);
    const persisted = edit.shots.map((shot: { id: string; trimInMs: number; trimOutMs: number | null }) => [shot.id, shot.trimInMs, shot.trimOutMs]);
    await page.goto(`/editor?project=${projectId}`); await page.reload();
    await expect(page.locator(".timeline-block")).toHaveCount(4);
    const restored = await (await page.request.get(`/api/editor?project=${projectId}`)).json();
    expect(restored.shots.map((shot: { id: string; trimInMs: number; trimOutMs: number | null }) => [shot.id, shot.trimInMs, shot.trimOutMs])).toEqual(persisted);
    const authored = await (await page.request.get(`/api/planner?project=${projectId}`)).json();
    expect(authored.shots.map((shot: { id: string }) => shot.id)).toEqual(originals.map((shot: { id: string }) => shot.id));
    expect((await page.request.get(`/api/media/${originals[1].assetId}`, { headers: { Range: "bytes=0-99" } })).status()).toBe(206);
    await exportEditor(page);
    const download = page.getByRole("link", { name: "Download", exact: true });
    await expect(download).toBeVisible({ timeout: 30_000 });
    const output = await page.request.get((await download.getAttribute("href"))!);
    expect(output.ok()).toBe(true); expect((await output.body()).length).toBeGreaterThan(1000);
    const after = await (await page.request.get("/api/jobs?limit=200")).json();
    expect(after.items.filter((job: { id: string }) => !known.has(job.id)).every((job: { kind: string }) => ["stitch", "export", "trim"].includes(job.kind))).toBe(true);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});
