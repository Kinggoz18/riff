import { createHmac, timingSafeEqual } from "node:crypto";

export function mediaUrl(origin: string, assetId: string, ttlSec: number, now: number, key: Buffer): string {
  const exp = Math.floor(now / 1000) + ttlSec;
  const sig = sign(assetId, exp, key);
  const base = origin.replace(/\/$/, "");
  return `${base}/api/media/${encodeURIComponent(assetId)}?exp=${exp}&sig=${sig}`;
}

export function verifyMediaSig(assetId: string, exp: number, sig: string, now: number, key: Buffer): boolean {
  if (!Number.isFinite(exp) || !Number.isInteger(exp) || exp * 1000 < now) return false;
  if (!/^[0-9a-f]+$/i.test(sig)) return false;
  const expected = sign(assetId, exp, key);
  if (expected.length !== sig.length) return false;
  try {
    return timingSafeEqual(Buffer.from(expected, "utf8"), Buffer.from(sig, "utf8"));
  } catch {
    return false;
  }
}

function sign(assetId: string, exp: number, key: Buffer): string {
  return createHmac("sha256", key).update(`${assetId}.${exp}`).digest("hex");
}
