/**
 * The animatic: the whole short at its real timing, so it can be watched before anything is spent. Each shot plays the best
 * free thing it has: its draft once one exists; before that, its layout drawn on this computer for a blocked shot, else its
 * picture, else a card with its words. Pure timing math.
 */
export interface AnimaticShot { id: string; durationSec: number; hasDraft?: boolean; hasLayout?: boolean; hasPicture?: boolean }
export type AnimaticSource = "draft" | "layout" | "picture" | "card";
export interface AnimaticSegment { id: string; index: number; startSec: number; endSec: number; source: AnimaticSource }

/** What a shot plays in the free animatic. Older callers that pass no picture flag keep "picture". */
export function animaticSource(s: AnimaticShot): AnimaticSource {
  if (s.hasDraft) return "draft";
  if (s.hasLayout) return "layout";
  if (s.hasPicture === false) return "card";
  return "picture";
}

export function animaticSegments(shots: readonly AnimaticShot[]): AnimaticSegment[] {
  let t = 0;
  return shots.map((s, index) => {
    const startSec = t;
    t += Math.max(0, s.durationSec);
    return { id: s.id, index, startSec, endSec: t, source: animaticSource(s) };
  });
}

/**
 * What the film approval is checked against: every shot's words, length, cut and staging, in order. Any change to them asks for
 * a new approval before pictures or drafts are made.
 */
export function filmKey(shots: ReadonlyArray<{ id: string; prompt: string; durationSec: number; cut: string; spec?: { scene?: unknown; recipe?: string } | null }>): string {
  let h = 2166136261;
  const text = JSON.stringify(shots.map((s) => [s.id, s.prompt, s.durationSec, s.cut, s.spec?.recipe ?? "", s.spec?.scene ? JSON.stringify(s.spec.scene) : ""]));
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 16777619) >>> 0;
  return `film_${h.toString(36)}_${shots.length}`;
}

export function animaticTotal(shots: readonly AnimaticShot[]): number {
  return shots.reduce((n, s) => n + Math.max(0, s.durationSec), 0);
}

/** The segment playing at time `t`. The end of the last shot still belongs to it. */
export function segmentAt(segments: readonly AnimaticSegment[], t: number): AnimaticSegment | null {
  if (!segments.length) return null;
  const last = segments[segments.length - 1]!;
  if (t >= last.endSec) return last;
  return segments.find((s) => t >= s.startSec && t < s.endSec) ?? segments[0]!;
}

/** The next shot after `id` to play, or null at the end. Play continues into it. */
export function nextSegment(segments: readonly AnimaticSegment[], id: string): AnimaticSegment | null {
  const i = segments.findIndex((s) => s.id === id);
  return i >= 0 ? segments[i + 1] ?? null : null;
}

/**
 * Local beat detection: spectral-flux style onsets from mono samples, no provider call. Returns beat times in seconds.
 * `minGapSec` keeps two onsets from landing on one beat.
 */
export function detectBeats(samples: Float32Array, sampleRate: number, opts: { minGapSec?: number } = {}): number[] {
  const hop = Math.max(1, Math.floor(sampleRate / 100));
  const win = hop * 2;
  const energy: number[] = [];
  for (let i = 0; i + win <= samples.length; i += hop) {
    let e = 0;
    for (let j = 0; j < win; j++) e += samples[i + j]! * samples[i + j]!;
    energy.push(e / win);
  }
  const flux = energy.map((e, i) => (i === 0 ? 0 : Math.max(0, e - energy[i - 1]!)));
  const mean = flux.reduce((a, b) => a + b, 0) / Math.max(1, flux.length);
  const sd = Math.sqrt(flux.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, flux.length));
  const threshold = mean + 2 * sd;
  const gap = Math.max(1, Math.round((opts.minGapSec ?? 0.25) * 100));
  const beats: number[] = [];
  let last = -gap;
  for (let i = 1; i < flux.length - 1; i++) {
    if (flux[i]! > threshold && flux[i]! >= flux[i - 1]! && flux[i]! >= flux[i + 1]! && i - last >= gap) {
      // The frame's true time: a hop is a whole number of samples, so it is only exactly 10 ms at rates divisible by 100.
      beats.push(+((i * hop) / sampleRate).toFixed(3));
      last = i;
    }
  }
  return beats;
}

/**
 * Snap shot cuts to the nearest beat within `toleranceSec`, keeping the total length and every shot at least `minSec`.
 * Returns new durations; a cut with no beat nearby stays where it was. `latest` is the last moment a cut may come, given the ones
 * before it: a clip is only so long, and one that would have to be longer to reach its beat goes to the beat before.
 */
export function snapToBeats(durations: readonly number[], beats: readonly number[], opts: { toleranceSec?: number; minSec?: number; latest?: (cut: number, before: readonly number[]) => number } = {}): number[] {
  const tol = opts.toleranceSec ?? 0.5;
  const min = opts.minSec ?? 1;
  const cuts: number[] = [];
  let t = 0;
  for (let i = 0; i < durations.length - 1; i++) { t += durations[i]!; cuts.push(t); }
  const total = durations.reduce((a, b) => a + b, 0);
  const snapped: number[] = [];
  let prev = 0;
  for (const cut of cuts) {
    // Where the clip has no room after the cut, a beat is looked for that much further before it.
    const latest = opts.latest?.(snapped.length, snapped) ?? Number.POSITIVE_INFINITY, wanted = Math.min(cut, latest), to = Math.min(cut + tol, latest);
    const near = beats.reduce<number | null>((best, b) => (b <= to && b >= to - 2 * tol && (best === null || Math.abs(b - wanted) < Math.abs(best - wanted)) ? b : best), null);
    const candidate = near ?? wanted;
    const next = Math.max(prev + min, Math.min(candidate, total - min * (durations.length - 1 - snapped.length - 0)));
    snapped.push(next);
    prev = next;
  }
  const out: number[] = [];
  let from = 0;
  for (const c of snapped) { out.push(+(c - from).toFixed(2)); from = c; }
  out.push(+(total - from).toFixed(2));
  return durations.length ? out : [];
}
