/** Recorded 8×8 steel PNG used by the fake provider. */
export const FAKE_STILL_URL = "https://files.example/fake/still.png";

export const FAKE_STILL_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAACXBIWXMAAAABAAAAAQBPJcTWAAAAEUlEQVR4nGOIrJ6BFTEMLQkAfxVbAZZQCigAAAAASUVORK5CYII=";

function decodeBase64(value: string): Uint8Array {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const clean = value.replace(/[^A-Za-z0-9+/]/g, "");
  const len = clean.length;
  const out = new Uint8Array(Math.floor((len * 3) / 4));
  let o = 0;
  for (let i = 0; i < len; i += 4) {
    const a = chars.indexOf(clean[i] ?? "A");
    const b = chars.indexOf(clean[i + 1] ?? "A");
    const c = chars.indexOf(clean[i + 2] ?? "A");
    const d = chars.indexOf(clean[i + 3] ?? "A");
    out[o++] = ((a << 2) | (b >> 4)) & 255;
    if (clean[i + 2] && clean[i + 2] !== "=") out[o++] = ((b << 4) | (c >> 2)) & 255;
    if (clean[i + 3] && clean[i + 3] !== "=") out[o++] = ((c << 6) | d) & 255;
  }
  return out.subarray(0, o);
}

let cached: Uint8Array | null = null;

export function fakeStillBytes(): Uint8Array {
  if (!cached) cached = decodeBase64(FAKE_STILL_BASE64);
  return cached;
}
