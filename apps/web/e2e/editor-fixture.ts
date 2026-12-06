import { studioClipBytes } from "./create-fixture";
import { expect, type Page } from "./test";

export function studioToneBytes(): Buffer {
  const rate = 8000, samples = rate * 4;
  const bytes = Buffer.alloc(44 + samples * 2);
  bytes.write("RIFF");
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(rate, 24);
  bytes.writeUInt32LE(rate * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36);
  bytes.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) bytes.writeInt16LE(Math.round(Math.sin(i * 2 * Math.PI * 440 / rate) * 4000), 44 + i * 2);
  return bytes;
}

export async function seedEditorMedia(page: Page, audio = false, count = 3) {
  const made = await page.request.post("/api/planner", { data: { action: "create-project" } });
  expect(made.ok(), await made.text()).toBe(true);
  const { id } = await made.json() as { id: string };
  for (const [cover, name] of [["realistic-3d", "Stage"], ["realistic", "Close-up"], ["cel", "Final card"]].slice(0, count)) {
    const upload = await page.request.post("/api/uploads", { timeout: 30_000, multipart: { file: { name: `${name}.mp4`, mimeType: "video/mp4", buffer: studioClipBytes(`apps/web/public/styles/${cover}.webp`) } } });
    expect(upload.ok(), await upload.text()).toBe(true);
    const { assetId } = await upload.json() as { assetId: string };
    const added = await page.request.post("/api/editor", { data: { action: "add-clip", projectId: id, assetId, name } });
    expect(added.ok(), await added.text()).toBe(true);
  }
  if (audio) {
    const upload = await page.request.post("/api/uploads", { multipart: { file: { name: "Studio bed.wav", mimeType: "audio/wav", buffer: studioToneBytes() } } });
    expect(upload.ok(), await upload.text()).toBe(true);
    const { assetId } = await upload.json() as { assetId: string };
    const state = await (await page.request.get(`/api/editor?project=${id}`)).json() as { sequenceRevision: number };
    const added = await page.request.post("/api/editor", { data: { action: "sequence-edit", projectId: id, expectedRevision: state.sequenceRevision, edit: {
      action: "musicAdd", music: { id: "studio_bed", assetId, title: "Studio bed", sourceDurationMs: 4000, trimInMs: 0, trimOutMs: null, startMs: 1000, volume: 1 },
    } } });
    expect(added.ok(), await added.text()).toBe(true);
  }
  await page.addInitScript(projectId => sessionStorage.setItem("riff.project", projectId), id);
  return id;
}
