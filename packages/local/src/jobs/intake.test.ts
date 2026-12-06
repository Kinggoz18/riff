import { expect, it } from "vitest";
import { fakeClipBytes, fakeStillBytes } from "@riff/core/testing";
import { probeUpload } from "./intake.js";

const upload = (bytes: Uint8Array, type: string) => ({ type, size: bytes.byteLength, stream: async function* () { yield bytes; } });
it("probes actual media and refuses invalid containers and disguised stills", async () => {
  const image = await probeUpload(upload(fakeStillBytes(), "image/png"), 20 * 1024 * 1024, "image");
  try { expect(image.probe.width).toBeGreaterThan(0); expect(image.probe.codec).toBe("png"); } finally { await image.cleanup(); }
  const clip = await probeUpload(upload(fakeClipBytes(), "video/mp4"), 200 * 1024 * 1024, "video");
  try { expect(clip.probe.durationSec).toBeGreaterThan(0); expect(clip.probe.codec).toBe("h264"); } finally { await clip.cleanup(); }
  await expect(probeUpload(upload(new TextEncoder().encode("not a movie"), "video/mp4"), 1000, "video")).rejects.toThrow("readable");
  await expect(probeUpload(upload(fakeStillBytes(), "video/mp4"), 1000000, "video")).rejects.toThrow("readable");
});
it("limits streamed bytes even when the declared file size lies", async () => {
  let consumed = 0;
  const file = { type: "video/mp4", size: 2, stream: async function* () { consumed++; yield new Uint8Array(3); consumed++; yield new Uint8Array(3); } };
  await expect(probeUpload(file, 2, "video")).rejects.toThrow();
  expect(consumed).toBe(1);
});
it("refuses a corrupt PNG, wrong image MIME and a truncated movie at intake", async () => {
  await expect(probeUpload(upload(new TextEncoder().encode("bad PNG"), "image/png"), 1000, "image")).rejects.toThrow("readable");
  await expect(probeUpload(upload(fakeStillBytes(), "image/jpeg"), 1000000, "image")).rejects.toThrow("readable");
  await expect(probeUpload(upload(fakeClipBytes().slice(0, 64), "video/mp4"), 1000000, "video")).rejects.toThrow("readable");
});
