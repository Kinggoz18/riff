/**
 * Files a browser sends straight to storage wait under `incoming/<owner>/<ms>-<random>` until the app has checked and
 * saved them (`deployment.uploads` "direct"). The key carries its time, so upkeep can drop the ones never finished.
 */
export const INCOMING_UPLOADS_PREFIX = "incoming";

/** How long an unfinished upload may wait before upkeep deletes it. */
export const INCOMING_UPLOAD_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const SHAPE = /^incoming\/([a-z0-9_.-]+)\/(\d{13})-([0-9a-f]{24})$/;

function ownerPart(ownerId: string): string {
  return ownerId.toLowerCase().replace(/[^a-z0-9_.-]/g, "");
}

/** A new waiting key for this person: their id, the time, and 12 random bytes as hex. */
export function incomingUploadKey(ownerId: string, now: number, randomHex: string): string {
  return `${INCOMING_UPLOADS_PREFIX}/${ownerPart(ownerId)}/${String(Math.trunc(now)).padStart(13, "0")}-${randomHex}`;
}

/** Whether a key is a waiting upload of this person's, so only they can finish it. */
export function isOwnIncomingUpload(key: string, ownerId: string): boolean {
  const match = SHAPE.exec(key);
  return Boolean(match && match[1] === ownerPart(ownerId));
}

/** Whether a waiting upload is older than a day, so its browser never finished it. */
export function isStaleIncomingUpload(key: string, now: number): boolean {
  const match = SHAPE.exec(key);
  return Boolean(match && now - Number(match[2]) > INCOMING_UPLOAD_MAX_AGE_MS);
}
