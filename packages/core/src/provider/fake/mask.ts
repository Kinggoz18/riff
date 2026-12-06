/** Off-center people mask on 32×32 that does not touch the left or right edge. */
export const FAKE_MASK_URL = "https://files.example/fake/mask.png";
export const FAKE_EMPTY_MASK_URL = "https://files.example/fake/mask-empty.png";

const FAKE_MASK_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAAAAABWESUoAAAACXBIWXMAAAABAAAAAQBPJcTWAAAAI0lEQVR4nGNkIABY6KbgP5IQ4wC5YVTBqILBpoCRkAJaugEAna0Bf5lw3XAAAAAASUVORK5CYII=";

const FAKE_EMPTY_MASK_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAAAAABWESUoAAAACXBIWXMAAAABAAAAAQBPJcTWAAAAFklEQVR4nGNkIABYRhWMKhhVMFIVAAAIDwB+Prw2AAAAAABJRU5ErkJggg==";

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

let maskCached: Uint8Array | null = null;
let emptyCached: Uint8Array | null = null;

export function fakeMaskBytes(): Uint8Array {
  if (!maskCached) maskCached = decodeBase64(FAKE_MASK_BASE64);
  return maskCached;
}

export function fakeEmptyMaskBytes(): Uint8Array {
  if (!emptyCached) emptyCached = decodeBase64(FAKE_EMPTY_MASK_BASE64);
  return emptyCached;
}
