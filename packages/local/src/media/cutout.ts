import { invalidInput } from "@riff/core";

export type CutoutStrength = "low" | "medium" | "high";
/** How far a pixel may sit from the backdrop colour (Euclidean RGB, 0 to 441) and still count as backdrop. */
const TOLERANCE: Record<CutoutStrength, number> = { low: 22, medium: 40, high: 66 };
const MAX_PIXELS = 25_000_000;

/** Edge refinement. Choke pulls the edge into the subject (positive) or lets the subject grow into the backdrop (negative). Feather softens the edge. */
export type CutoutRefine = { feather: number; choke: number };
export const FEATHER_MAX = 4;
export const CHOKE_MAX = 2;

export function parseCutoutRefine(raw: unknown): CutoutRefine | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const row = raw as Record<string, unknown>;
  const clamp = (v: unknown, max: number, min = 0) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : 0);
  const feather = clamp(row.feather, FEATHER_MAX), choke = clamp(row.choke, CHOKE_MAX, -CHOKE_MAX);
  return feather === 0 && choke === 0 ? undefined : { feather, choke };
}

export type CutoutResult = { png: Buffer; width: number; height: number; removedShare: number; backdrop: [number, number, number] };

const distance = (data: Uint8Array, at: number, r: number, g: number, b: number) => Math.hypot(data[at]! - r, data[at + 1]! - g, data[at + 2]! - b);
const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

/**
 * Removes a plain backdrop locally: the colour is read from the picture's edge, and everything that matches it and
 * connects to the edge becomes transparent. Pictures with busy backgrounds are refused rather than cut badly.
 * Runs on this computer and costs nothing.
 */
export async function cutoutPlainBackground(input: Uint8Array, strength: CutoutStrength = "medium", maxEdge?: number, refine?: CutoutRefine): Promise<CutoutResult> {
  const { default: sharp } = await import("sharp");
  let pipeline = sharp(input, { limitInputPixels: MAX_PIXELS, failOn: "none" }).rotate();
  const meta = await pipeline.metadata().catch(() => null);
  if (!meta?.width || !meta.height) throw invalidInput("This picture could not be read.", "Choose a PNG, JPEG or WebP image.");
  if (maxEdge && Math.max(meta.width, meta.height) > maxEdge) pipeline = pipeline.resize({ width: maxEdge, height: maxEdge, fit: "inside" });
  const { data, info } = await pipeline.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const px = (x: number, y: number) => (y * width + x) * 4;

  const edge: number[] = [];
  for (let x = 0; x < width; x++) edge.push(px(x, 0), px(x, height - 1));
  for (let y = 1; y < height - 1; y++) edge.push(px(0, y), px(width - 1, y));
  const base: [number, number, number] = [median(edge.map(at => data[at]!)), median(edge.map(at => data[at + 1]!)), median(edge.map(at => data[at + 2]!))];
  const tolerance = TOLERANCE[strength];
  const near = edge.filter(at => distance(data, at, ...base) <= tolerance).length;
  if (near / edge.length < 0.85) throw invalidInput("This picture’s background is not plain enough to remove here.", "Use a picture on a solid or studio backdrop, or try the Strong setting.");

  const background = new Uint8Array(width * height);
  const queue = new Int32Array(width * height);
  let head = 0, tail = 0;
  const push = (x: number, y: number) => {
    const at = y * width + x;
    if (background[at] || distance(data, at * 4, ...base) > tolerance) return;
    background[at] = 1; queue[tail++] = at;
  };
  for (let x = 0; x < width; x++) { push(x, 0); push(x, height - 1); }
  for (let y = 0; y < height; y++) { push(0, y); push(width - 1, y); }
  while (head < tail) {
    const at = queue[head++]!; const x = at % width, y = (at - x) / width;
    if (x > 0) push(x - 1, y);
    if (x < width - 1) push(x + 1, y);
    if (y > 0) push(x, y - 1);
    if (y < height - 1) push(x, y + 1);
  }
  const removedShare = tail / (width * height);
  if (removedShare < 0.02) throw invalidInput("There was nothing to remove.", "The backdrop did not match the edge colour. Try a stronger setting.");
  if (removedShare > 0.97) throw invalidInput("Almost the whole picture matched the backdrop.", "Try a lower setting, or a picture with a clearer subject.");

  if (refine && refine.choke !== 0) shiftEdge(background, width, height, refine.choke);
  if (refine) {
    const alpha = new Float32Array(width * height);
    for (let i = 0; i < alpha.length; i++) alpha[i] = background[i] ? 0 : 255;
    const soft = refine.feather > 0 ? boxBlur(alpha, width, height, refine.feather) : alpha;
    const refined = Buffer.from(data);
    for (let i = 0; i < soft.length; i++) refined[i * 4 + 3] = Math.round(soft[i]!);
    const png = await sharp(refined, { raw: { width, height, channels: 4 } }).png({ compressionLevel: 9 }).toBuffer();
    return { png, width, height, removedShare, backdrop: base };
  }
  // Alpha is hard inside and outside; a one pixel soft edge removes the stair-step along the cut.
  const alpha = new Uint8Array(width * height);
  for (let i = 0; i < alpha.length; i++) alpha[i] = background[i] ? 0 : 255;
  const out = Buffer.from(data);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const at = y * width + x;
    out[at * 4 + 3] = alpha[at]!;
    if (background[at]) continue;
    let touching = 0, seen = 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      seen++; if (background[ny * width + nx]) touching++;
    }
    if (touching) out[at * 4 + 3] = Math.round(255 * (1 - (0.5 * touching) / Math.max(1, seen)));
  }
  const png = await sharp(out, { raw: { width, height, channels: 4 } }).png({ compressionLevel: 9 }).toBuffer();
  return { png, width, height, removedShare, backdrop: base };
}

/** Grow the backdrop (positive amount, the subject shrinks) or shrink it (negative) by whole pixels, four-neighbour. */
function shiftEdge(background: Uint8Array, width: number, height: number, amount: number): void {
  const grow = amount > 0;
  for (let step = 0; step < Math.abs(amount); step++) {
    const next = Uint8Array.from(background);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const at = y * width + x;
      const touches = (x > 0 && background[at - 1] === (grow ? 1 : 0)) || (x < width - 1 && background[at + 1] === (grow ? 1 : 0)) || (y > 0 && background[at - width] === (grow ? 1 : 0)) || (y < height - 1 && background[at + width] === (grow ? 1 : 0));
      if (touches) next[at] = grow ? 1 : 0;
    }
    background.set(next);
  }
}

/** Separable box blur of one channel with the given radius in pixels. */
function boxBlur(src: Float32Array, width: number, height: number, radius: number): Float32Array {
  const pass = (input: Float32Array, horizontal: boolean) => {
    const out = new Float32Array(input.length);
    const size = 2 * radius + 1;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let k = -radius; k <= radius; k++) {
        const xx = horizontal ? Math.min(width - 1, Math.max(0, x + k)) : x;
        const yy = horizontal ? y : Math.min(height - 1, Math.max(0, y + k));
        sum += input[yy * width + xx]!;
      }
      out[y * width + x] = sum / size;
    }
    return out;
  };
  return pass(pass(src, true), false);
}
