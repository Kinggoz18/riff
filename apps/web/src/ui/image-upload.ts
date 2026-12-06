import { isStartFrameType, START_FRAME_MAX_BYTES } from "@riff/core";

export async function uploadImage(file: File): Promise<{ ok: true; assetId: string } | { ok: false; message: string; hint: string }> {
  if (!isStartFrameType(file.type) || file.size > START_FRAME_MAX_BYTES) return { ok: false, message: "Use a PNG, JPEG, or WebP under 20 MB.", hint: "Try another image." };
  try {
    const form = new FormData(); form.set("file", file);
    const res = await fetch("/api/uploads", { method: "POST", body: form });
    const data = (await res.json().catch(() => ({}))) as { assetId?: string; message?: string; hint?: string };
    if (!res.ok || !data.assetId) return { ok: false, message: data.message ?? "The image could not be uploaded.", hint: data.hint ?? "Try again." };
    return { ok: true, assetId: data.assetId };
  } catch { return { ok: false, message: "The upload failed.", hint: "Check your connection and try again." }; }
}
