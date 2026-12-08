/** The extension a downloaded file is saved with, from the kind and type it was stored as. */
export function downloadExtension(asset: { kind: string; contentType: string }): string {
  const type = asset.contentType.toLowerCase();
  if (asset.kind === "audio") return type.includes("wav") ? "wav" : type.includes("mpeg") ? "mp3" : type.includes("aac") ? "aac" : "m4a";
  if (asset.kind === "image") return type.includes("jpeg") ? "jpg" : type.includes("webp") ? "webp" : "png";
  return type.includes("quicktime") ? "mov" : type.includes("webm") ? "webm" : "mp4";
}
