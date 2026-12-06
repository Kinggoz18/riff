import { invalidInput, isRiffError, iso, newId, systemClock, type Clock, type Repository, type Storage } from "@riff/core";
import { AUDIO_MAX_BYTES, isAudioUploadType, probeUpload } from "./intake.js";

const EXT: Record<string, string> = { "audio/mpeg": "mp3", "audio/wav": "wav", "audio/x-wav": "wav", "audio/mp4": "m4a", "audio/x-m4a": "m4a", "audio/aac": "aac" };

/** Save an uploaded sound as an audio asset. The container, a real audio stream and the length are checked before anything is stored. */
export async function saveAudioAsset(opts: {
  ownerId: string;
  file: { name?: string; type: string; size: number; stream: () => AsyncIterable<Uint8Array> };
  repository: Repository;
  storage: Storage;
  clock?: Clock;
}): Promise<{ assetId: string }> {
  if (!isAudioUploadType(opts.file.type)) throw invalidInput("Use an MP3, WAV or M4A file.", "Try another file.");
  const intake = await probeUpload(opts.file, AUDIO_MAX_BYTES, "audio");
  const clock = opts.clock ?? systemClock;
  const id = newId("asset", clock);
  const storageKey = `assets/${opts.ownerId.toLowerCase()}/${id.toLowerCase()}/original.${EXT[opts.file.type] ?? "bin"}`;
  try {
    const info = await opts.storage.put(storageKey, intake.stream(), { contentType: opts.file.type, contentLength: opts.file.size });
    const name = (opts.file.name ?? "").replace(/\.[^.]+$/, "").trim().slice(0, 80);
    await opts.repository.saveAsset({
      id, ownerId: opts.ownerId, kind: "audio", source: "upload", storageKey: info.key, contentType: info.contentType, bytes: info.bytes,
      width: null, height: null, durationSec: intake.probe.durationSec, posterKey: null, ...(name ? { name } : {}), createdAt: iso(clock.now()),
    });
  } catch (e) {
    await intake.cleanup();
    await opts.storage.delete(storageKey).catch(() => undefined);
    if (isRiffError(e)) throw e;
    throw invalidInput("The sound could not be saved.", "Try another file.");
  }
  await intake.cleanup();
  return { assetId: id };
}
