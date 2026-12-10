import { invalidInput } from "@riff/core";

export type CutoutStrength = "low" | "medium" | "high";
/**
 * How far from the backdrop a pixel may be and still count as backdrop, in CIELAB units (about 2.3 is a just-visible change).
 * `global` is the distance from the backdrop as modelled at that spot; `step` is the most two neighbouring backdrop pixels may
 * differ, so the backdrop is followed across its own light falloff but never across the subject's edge. A pixel darker than
 * the backdrop with the same colour is a shadow on it: its lightness counts only `shadow` as much, down to `deepest` below
 * the backdrop; anything darker is not a shadow but a dark subject.
 */
const TOLERANCE: Record<CutoutStrength, { global: number; step: number; shadow: number; deepest: number }> = {
  low: { global: 9, step: 2.5, shadow: 0.8, deepest: 14 },
  medium: { global: 16, step: 4, shadow: 0.5, deepest: 26 },
  high: { global: 26, step: 6.5, shadow: 0.35, deepest: 36 },
};
const MAX_PIXELS = 25_000_000;
/** The backdrop is found on a copy this size (long edge), so a save is quick and a preview matches it. */
const ANALYSIS_EDGE = 1280;
/** A preview's copy: smaller, so it keeps up with the sliders. Feather and choke scale with the copy, so both look the same. */
const PREVIEW_ANALYSIS_EDGE = 800;
const REFINE_BASE = 800;
/** Photos (this size and up) are smoothed first, so JPEG noise does not read as an edge. */
const DENOISE_FROM = 400;
/** At least this share of the picture's edge must be backdrop; the rest may be the subject running off the frame. */
const PLAIN_SHARE = 0.45;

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

const LINEAR = Float32Array.from({ length: 256 }, (_, i) => { const c = i / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
const labF = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
/** sRGB (0 to 255, whole numbers) to CIELAB (D65), written at `at`. */
function labInto(r: number, g: number, b: number, out: Float32Array, at: number): void {
  const R = LINEAR[r]!, G = LINEAR[g]!, B = LINEAR[b]!;
  const fx = labF((0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047), fy = labF(0.2126 * R + 0.7152 * G + 0.0722 * B), fz = labF((0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883);
  out[at] = 116 * fy - 16; out[at + 1] = 500 * (fx - fy); out[at + 2] = 200 * (fy - fz);
}

/** A smooth backdrop: one quadratic surface per colour channel over the frame, so light falloff, a vignette or a gradient fit. */
type Backdrop = { coef: Float64Array[] };
const TERMS = 6;
const terms = (u: number, v: number, out: Float64Array) => { out[0] = 1; out[1] = u; out[2] = v; out[3] = u * u; out[4] = v * v; out[5] = u * v; };
function backdropAt(model: Backdrop, u: number, v: number, t: Float64Array): [number, number, number] {
  terms(u, v, t);
  const ch = (c: Float64Array) => { let sum = 0; for (let k = 0; k < TERMS; k++) sum += c[k]! * t[k]!; return Math.min(255, Math.max(0, Math.round(sum))); };
  return [ch(model.coef[0]!), ch(model.coef[1]!), ch(model.coef[2]!)];
}
/** Least squares for each channel through the given points (normal equations, solved by elimination). */
function fitBackdrop(points: { u: number; v: number; rgb: [number, number, number] }[]): Backdrop {
  const t = new Float64Array(TERMS);
  const ata = Array.from({ length: TERMS }, () => new Float64Array(TERMS));
  const atb = Array.from({ length: 3 }, () => new Float64Array(TERMS));
  for (const p of points) {
    terms(p.u, p.v, t);
    for (let i = 0; i < TERMS; i++) { for (let j = 0; j < TERMS; j++) ata[i]![j]! += t[i]! * t[j]!; for (let c = 0; c < 3; c++) atb[c]![i]! += t[i]! * p.rgb[c]!; }
  }
  // A little ridge keeps a fit from a few points (or one edge only) from bending wildly.
  for (let i = 1; i < TERMS; i++) ata[i]![i]! += 1e-3 * points.length;
  return { coef: atb.map((b) => solve(ata.map((row) => Float64Array.from(row)), Float64Array.from(b))) };
}
function solve(a: Float64Array[], b: Float64Array): Float64Array {
  const n = b.length;
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) if (Math.abs(a[row]![col]!) > Math.abs(a[pivot]![col]!)) pivot = row;
    [a[col], a[pivot]] = [a[pivot]!, a[col]!]; [b[col], b[pivot]] = [b[pivot]!, b[col]!];
    const d = a[col]![col]! || 1e-9;
    for (let row = col + 1; row < n; row++) {
      const f = a[row]![col]! / d;
      for (let k = col; k < n; k++) a[row]![k]! -= f * a[col]![k]!;
      b[row]! -= f * b[col]!;
    }
  }
  const x = new Float64Array(n);
  for (let row = n - 1; row >= 0; row--) { let sum = b[row]!; for (let k = row + 1; k < n; k++) sum -= a[row]![k]! * x[k]!; x[row] = sum / (a[row]![row]! || 1e-9); }
  return x;
}

/**
 * Removes a plain backdrop locally: a studio sweep, a wall or a seamless paper, lit evenly or with falloff, with soft shadows.
 * The backdrop is read from the picture's edge as a smooth surface (parts of the edge the subject runs off are left out), then
 * followed in from the edge while it stays close to that surface and changes smoothly; whatever it cannot reach is the
 * subject. Soft edges keep their partial transparency with the backdrop's colour taken out of them. Pictures whose edge is
 * mostly not backdrop are refused rather than cut badly. Runs on this computer and costs nothing.
 */
export async function cutoutPlainBackground(input: Uint8Array, strength: CutoutStrength = "medium", maxEdge?: number, refine?: CutoutRefine): Promise<CutoutResult> {
  const { default: sharp } = await import("sharp");
  const source = await sharp(input, { limitInputPixels: MAX_PIXELS, failOn: "none" }).rotate().toColourspace("srgb").removeAlpha().raw().toBuffer({ resolveWithObject: true })
    .catch(() => { throw invalidInput("This picture could not be read.", "Choose a PNG, JPEG or WebP image."); });
  const natW = source.info.width, natH = source.info.height;
  if (!natW || !natH || source.info.channels !== 3) throw invalidInput("This picture could not be read.", "Choose a PNG, JPEG or WebP image.");
  const raw = (data: Buffer, width: number, height: number, channels: 1 | 3 | 4) => sharp(data, { raw: { width, height, channels } });
  const fit = (edge: number) => { const k = Math.min(1, edge / Math.max(natW, natH)); return [Math.max(1, Math.round(natW * k)), Math.max(1, Math.round(natH * k))] as const; };

  // The copy the backdrop is found on.
  const [width, height] = fit(maxEdge ? PREVIEW_ANALYSIS_EDGE : ANALYSIS_EDGE);
  let study = width === natW && height === natH ? raw(source.data, natW, natH, 3) : raw(source.data, natW, natH, 3).resize(width, height, { kernel: "mitchell" });
  if (Math.max(width, height) >= DENOISE_FROM) study = study.median(3);
  const data = await study.raw().toBuffer();
  const n = width * height;
  const lab = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) labInto(data[i * 3]!, data[i * 3 + 1]!, data[i * 3 + 2]!, lab, i * 3);
  const uOf = (x: number, w: number) => (w > 1 ? (2 * x) / (w - 1) - 1 : 0);
  const tol = TOLERANCE[strength];
  const t = new Float64Array(TERMS);

  // The backdrop from the edge: a band two pixels deep, fitted, then fitted again without the points that fit worst (where
  // the subject runs off the frame), twice.
  const band: { u: number; v: number; rgb: [number, number, number]; at: number }[] = [];
  const depth = Math.min(2, Math.floor(Math.min(width, height) / 4) || 1);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (x >= depth && y >= depth && x < width - depth && y < height - depth) continue;
    const at = y * width + x;
    band.push({ u: uOf(x, width), v: uOf(y, height), rgb: [data[at * 3]!, data[at * 3 + 1]!, data[at * 3 + 2]!], at });
  }
  const modelLab = new Float32Array(3);
  const residual = (model: Backdrop, p: (typeof band)[number]) => {
    const [r, g, b] = backdropAt(model, p.u, p.v, t);
    labInto(r, g, b, modelLab, 0);
    return Math.hypot(lab[p.at * 3]! - modelLab[0]!, lab[p.at * 3 + 1]! - modelLab[1]!, lab[p.at * 3 + 2]! - modelLab[2]!);
  };
  let model = fitBackdrop(band);
  let kept = band;
  for (const keep of [0.6, 0]) {
    const scored = kept.map((p) => ({ p, r: residual(model, p) })).sort((a, b) => a.r - b.r);
    const cut = keep ? Math.max(12, Math.floor(scored.length * keep)) : scored.length;
    const limit = keep ? Infinity : Math.max(tol.global, 2.5 * scored[Math.floor(scored.length / 2)]!.r);
    const next = scored.slice(0, cut).filter((row) => row.r <= limit).map((row) => row.p);
    if (next.length >= 12) { kept = next; model = fitBackdrop(kept); }
  }
  const onBackdrop = band.filter((p) => residual(model, p) <= tol.global).length;
  if (onBackdrop / band.length < PLAIN_SHARE) throw invalidInput("This picture’s background is not plain enough to remove here.", "Use a picture on a solid or studio backdrop, or try the Strong setting.");

  // The backdrop as modelled at every pixel, and how far each pixel sits from it.
  const back = new Uint8Array(n * 3);
  const backLab = new Float32Array(n * 3);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const at = y * width + x;
    const [r, g, b] = backdropAt(model, uOf(x, width), uOf(y, height), t);
    back[at * 3] = r; back[at * 3 + 1] = g; back[at * 3 + 2] = b;
    labInto(r, g, b, backLab, at * 3);
  }
  const weighted = (dL: number, da: number, db: number) => (dL < -tol.deepest ? Infinity : Math.hypot(dL < 0 ? dL * tol.shadow : dL, da, db));
  const far = (at: number) => weighted(lab[at * 3]! - backLab[at * 3]!, lab[at * 3 + 1]! - backLab[at * 3 + 1]!, lab[at * 3 + 2]! - backLab[at * 3 + 2]!);
  // A shadow is reached only by following the backdrop into it, a little darker at each step: never straight from the frame's
  // edge, and never across a hard edge, so a dark subject in the backdrop's own colour stays.
  const plainFar = (at: number) => Math.hypot(lab[at * 3]! - backLab[at * 3]!, lab[at * 3 + 1]! - backLab[at * 3 + 1]!, lab[at * 3 + 2]! - backLab[at * 3 + 2]!);
  const step = (from: number, to: number) => Math.hypot(lab[to * 3]! - lab[from * 3]!, lab[to * 3 + 1]! - lab[from * 3 + 1]!, lab[to * 3 + 2]! - lab[from * 3 + 2]!);

  const background = new Uint8Array(n);
  const queue = new Int32Array(n);
  let head = 0, tail = 0;
  const seed = (at: number) => { if (!background[at] && plainFar(at) <= tol.global) { background[at] = 1; queue[tail++] = at; } };
  for (let x = 0; x < width; x++) { seed(x); seed((height - 1) * width + x); }
  for (let y = 0; y < height; y++) { seed(y * width); seed(y * width + width - 1); }
  const reach = (from: number, to: number) => { if (!background[to] && far(to) <= tol.global && step(from, to) <= tol.step) { background[to] = 1; queue[tail++] = to; } };
  while (head < tail) {
    const at = queue[head++]!; const x = at % width;
    if (x > 0) reach(at, at - 1);
    if (x < width - 1) reach(at, at + 1);
    if (at >= width) reach(at, at - width);
    if (at < n - width) reach(at, at + width);
  }
  const removedShare = tail / n;
  if (removedShare < 0.02) throw invalidInput("There was nothing to remove.", "The backdrop did not match the edge colour. Try a stronger setting.");
  if (removedShare > 0.97) throw invalidInput("Almost the whole picture matched the backdrop.", "Try a lower setting, or a picture with a clearer subject.");

  // Feather and choke follow the copy's size, so a preview and a save look alike.
  const scale = Math.max(1, Math.max(width, height) / REFINE_BASE);
  if (refine && refine.choke !== 0) shiftEdge(background, width, height, Math.round(refine.choke * scale));
  // The backdrop just beside each pixel near the cut, read from the backdrop itself (the smooth model is a little off right at
  // an edge): what an edge pixel is compared with, and what is taken out of its colour.
  const local = new Int16Array(n * 3).fill(-1);
  const reachOut = 3 + (refine ? Math.round(refine.feather * scale) + Math.abs(Math.round(refine.choke * scale)) : 0);
  {
    // Box sums of the backdrop's colour and count, so each pixel's neighbourhood is read in constant time.
    const stride = width + 1;
    const sums = [new Float64Array(stride * (height + 1)), new Float64Array(stride * (height + 1)), new Float64Array(stride * (height + 1)), new Float64Array(stride * (height + 1))];
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const at = y * width + x, o = (y + 1) * stride + x + 1, on = background[at] ? 1 : 0;
      for (let c = 0; c < 4; c++) sums[c]![o] = (c < 3 ? on * data[at * 3 + c]! : on) + sums[c]![o - 1]! + sums[c]![o - stride]! - sums[c]![o - stride - 1]!;
    }
    const box = (c: number, x0: number, y0: number, x1: number, y1: number) => sums[c]![(y1 + 1) * stride + x1 + 1]! - sums[c]![y0 * stride + x1 + 1]! - sums[c]![(y1 + 1) * stride + x0]! + sums[c]![y0 * stride + x0]!;
    for (let at = 0; at < n; at++) {
      if (background[at]) continue;
      const x = at % width, y = (at - x) / width;
      const x0 = Math.max(0, x - reachOut), y0 = Math.max(0, y - reachOut), x1 = Math.min(width - 1, x + reachOut), y1 = Math.min(height - 1, y + reachOut);
      const count = box(3, x0, y0, x1, y1);
      if (count > 0) for (let c = 0; c < 3; c++) local[at * 3 + c] = Math.round(box(c, x0, y0, x1, y1) / count);
    }
  }
  let alpha: Float32Array = new Float32Array(n);
  for (let at = 0; at < n; at++) {
    if (background[at]) continue;
    const x = at % width, y = (at - x) / width;
    let touching = 0, seen = 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      seen++; if (background[ny * width + nx]) touching++;
    }
    if (refine) { alpha[at] = 255; continue; }
    // JPEG smears colour up to two pixels past an edge, so the soft edge is read two pixels deep.
    let near = touching > 0;
    for (let yy = Math.max(0, y - 2); yy <= Math.min(height - 1, y + 2) && !near; yy++) for (let xx = Math.max(0, x - 2); xx <= Math.min(width - 1, x + 2); xx++) if (background[yy * width + xx]) { near = true; break; }
    if (!near) { alpha[at] = 255; continue; }
    // An edge pixel is part subject, part backdrop: how much is subject, from how far it sits from the backdrop compared with
    // the subject just inside it. A cut through a flat colour keeps the one-pixel soft step.
    const [br, bg, bb] = local[at * 3]! >= 0 ? [local[at * 3]!, local[at * 3 + 1]!, local[at * 3 + 2]!] : [back[at * 3]!, back[at * 3 + 1]!, back[at * 3 + 2]!];
    const rgbFar = (i: number) => Math.hypot(data[i * 3]! - br, data[i * 3 + 1]! - bg, data[i * 3 + 2]! - bb);
    let inside = 0;
    for (let yy = Math.max(0, y - 2); yy <= Math.min(height - 1, y + 2); yy++) for (let xx = Math.max(0, x - 2); xx <= Math.min(width - 1, x + 2); xx++) {
      const i = yy * width + xx; if (!background[i]) inside = Math.max(inside, rgbFar(i));
    }
    const step01 = touching ? 1 - (0.5 * touching) / Math.max(1, seen) : 1;
    const mixed = inside >= 24 ? Math.min(1, rgbFar(at) / inside) : 1;
    // A pixel that is all but backdrop (noise on it) goes with the backdrop.
    alpha[at] = mixed < 0.2 ? 0 : Math.round(255 * Math.min(step01, mixed));
  }
  if (refine && refine.feather > 0) alpha = boxBlur(alpha, width, height, Math.round(refine.feather * scale));

  // The picture at the size asked for, with the alpha brought to it and the backdrop's colour taken out of soft edges.
  const [outW, outH] = fit(maxEdge ?? Math.max(natW, natH));
  const rgb = outW === natW && outH === natH ? source.data : await raw(source.data, natW, natH, 3).resize(outW, outH, { kernel: "lanczos3" }).raw().toBuffer();
  const mask = Buffer.from(Uint8Array.from(alpha, (a) => Math.round(Math.min(255, Math.max(0, a)))));
  // Kept to one channel: a resized one-channel image otherwise comes back as sRGB, three values a pixel, and would be read
  // as a stretched, striped mask whenever the output is not the analysed copy's size (a preview, a large photo).
  const outAlpha = outW === width && outH === height ? mask : await raw(mask, width, height, 1).resize(outW, outH, { kernel: outW > width ? "linear" : "mitchell" }).extractChannel(0).raw().toBuffer();
  if (outAlpha.length !== outW * outH) throw new Error(`cutout mask is ${outAlpha.length} bytes for ${outW}x${outH}`);
  const out = Buffer.alloc(outW * outH * 4);
  for (let y = 0; y < outH; y++) for (let x = 0; x < outW; x++) {
    const at = y * outW + x;
    const a = outAlpha[at]!;
    out[at * 4 + 3] = a;
    let r = rgb[at * 3]!, g = rgb[at * 3 + 1]!, b = rgb[at * 3 + 2]!;
    if (a > 0 && a < 255) {
      const ax = Math.min(width - 1, Math.floor((x * width) / outW)), ay = Math.min(height - 1, Math.floor((y * height) / outH));
      const li = (ay * width + ax) * 3;
      const [br, bg, bb] = local[li]! >= 0 ? [local[li]!, local[li + 1]!, local[li + 2]!] : backdropAt(model, uOf(x, outW), uOf(y, outH), t);
      // The edge's own colour without the backdrop mixed in, kept within reach of what was there so a small error in the
      // backdrop's colour is never multiplied into a bright fringe.
      const k = Math.max(0.25, a / 255);
      const unmix = (v: number, back: number) => Math.round(Math.min(255, Math.max(0, v + Math.max(-60, Math.min(60, ((v - back) * (1 - k)) / k)))));
      r = unmix(r, br); g = unmix(g, bg); b = unmix(b, bb);
    }
    out[at * 4] = r; out[at * 4 + 1] = g; out[at * 4 + 2] = b;
  }
  const png = await raw(out, outW, outH, 4).png({ compressionLevel: 9 }).toBuffer();
  return { png, width: outW, height: outH, removedShare, backdrop: backdropAt(model, 0, 0, t) };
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
