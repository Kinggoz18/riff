import { invalidInput } from "../errors.js";
import type { ModelCapabilities } from "../provider/schema.js";
import type { IdentityMap } from "./map.js";
export type VideoPiece = { index: number; startSec: number; endSec: number; durationSec: number; callSec: number; overlapSec: number; shotCut: boolean; sourceCutOffsetsSec?: number[] };
/**
 * `closeCuts`: joins that could not be kept half a second clear of a moment someone enters or leaves, with how clear each
 * is. The plan still stands (the quietest point was used); whoever reads it can say so.
 */
export type VideoPieces = { version: 1; durationSec: number; pieces: VideoPiece[]; closeCuts?: Array<{ atSec: number; clearSec: number }> };
export type CutHints = { shots: number[]; pauses: number[] };
const epsilon = 0.00001;
/** Thrown inside the one retry with an extra piece, never to a caller. */
class NoClearCut extends Error {}
/** A track that drops out and is back within this long is one person who stayed: a hand over the face, a turn of the head. */
export const TRACK_BRIDGE_SEC = 1;
/**
 * The moments someone enters or leaves the frame. A person is tracked by their face, so a face that is covered or turned
 * away for a moment drops out of its track and comes back: that is not someone leaving and entering (a signer whose hands
 * cross their face never left). Only a gap longer than `TRACK_BRIDGE_SEC` counts, beside a track's own start and end.
 */
export function personTransitions(map?: IdentityMap): number[] {
  if (!map) return [];
  const changes: number[] = [];
  const interval = 1 / map.analysis.sampleFps;
  const gone = Math.max(interval * 2, TRACK_BRIDGE_SEC);
  for (const person of map.analysis.persons) {
    const observations = person.observations;
    for (let i = 0; i < observations.length; i++) {
      const row = observations[i]!, before = observations[i - 1], after = observations[i + 1];
      // The same bridge holds at the clip's own ends: a face first read, or last read, within it was there all along.
      if ((!before || row.tSec - before.tSec > gone) && row.tSec > (before ? interval : gone)) changes.push(row.tSec);
      if ((!after || after.tSec - row.tSec > gone) && row.tSec < map.analysis.durationSec - (after ? interval * 2 : gone)) changes.push(row.tSec + interval);
    }
  }
  return changes;
}
/** Balanced source windows respect both source and output constraints. No provider defaults here. */
export function planVideoPieces(opts: { durationSec: number; caps: ModelCapabilities; hasSource: boolean; sourceBytes?: number; hasReferences?: boolean; map?: IdentityMap; hints?: CutHints; minimumPieces?: number; /** Set by the one retry with an extra piece: a plan that still has no clear cut comes back as null. */ strict?: boolean }): VideoPieces {
  const { sourceClip: source, output } = opts.caps;
  const min = Math.max(output.min ?? 0, opts.hasSource ? source.min ?? 0 : 0);
  let max = Math.min(output.max ?? Infinity, ...(opts.hasSource ? [source.max ?? Infinity, source.totalMax ?? Infinity] : []));
  if (opts.hasSource && source.sizeMb && opts.sourceBytes) max = Math.min(max, opts.durationSec * source.sizeMb * 1_000_000 * 0.95 / opts.sourceBytes);
  if (!(opts.durationSec > 0) || max < min || !(max > 0)) throw invalidInput("The model has no usable length for this clip.", "Choose another model.");
  const count = Math.max(1, opts.minimumPieces ?? 1, Math.ceil((opts.durationSec - epsilon) / max));
  if (opts.durationSec / count < min - epsilon) throw invalidInput(`This clip cannot split into pieces between ${min} and ${max} s.`, "Choose another model.");
  const transitions = personTransitions(opts.map);
  const safe = (at: number) => transitions.every(change => Math.abs(change - at) > 0.5);
  const hints = opts.hints ?? { shots: [], pauses: [] };
  const bounds = [0]; const shot = new Set<number>(); const close: Array<{ atSec: number; clearSec: number }> = [];
  for (let i = 1; i < count; i++) {
    const previous = bounds.at(-1)!;
    const target = opts.durationSec * i / count;
    const low = Math.max(previous + min, opts.durationSec - (count - i) * max);
    const high = Math.min(previous + max, opts.durationSec - (count - i) * min);
    const inBounds = (at: number) => at >= low - epsilon && at <= high + epsilon;
    const fits = (at: number) => inBounds(at) && safe(at);
    const nearest = (values: number[], actualCut = false) => values.filter(at => (actualCut ? inBounds(at) : fits(at)) && Math.abs(at - target) <= Math.max(1, Math.min(2, max * 0.2))).sort((a, b) => Math.abs(a - target) - Math.abs(b - target))[0];
    // Face tracks naturally change at a scene cut; they must not move that cut into a shot.
    const scene = nearest(hints.shots, true);
    let at = scene ?? nearest(hints.pauses) ?? (fits(target) ? target : undefined);
    if (at === undefined) {
      const choices = Array.from({ length: Math.max(1, Math.ceil((high - low) * 20)) + 1 }, (_, j) => Math.min(high, low + j / 20));
      at = nearest(choices);
    }
    if (at === undefined && opts.strict) throw new NoClearCut();
    if (at === undefined && opts.map && opts.durationSec / (count + 1) >= min) {
      // One more piece may give every join a clear place. One, not many: each piece is a paid call.
      try { return planVideoPieces({ ...opts, minimumPieces: count + 1, strict: true }); } catch (error) { if (!(error instanceof NoClearCut)) throw error; }
    }
    if (at === undefined) {
      // No clear place: the quietest one is used (the point farthest from anyone entering or leaving), and it is named.
      const clear = (value: number) => Math.min(...transitions.map((change) => Math.abs(change - value)));
      const choices = Array.from({ length: Math.max(1, Math.ceil((high - low) * 20)) + 1 }, (_, j) => Math.min(high, low + j / 20));
      at = choices.sort((a, b) => clear(b) - clear(a) || Math.abs(a - target) - Math.abs(b - target))[0]!;
      close.push({ atSec: Math.round(at * 100) / 100, clearSec: Math.round(clear(at) * 100) / 100 });
    }
    bounds.push(at); if (scene !== undefined) shot.add(i);
  }
  bounds.push(opts.durationSec);
  const pieces = Array.from({ length: count }, (_, index) => {
    let startSec = bounds[index]!;
    const endSec = bounds[index + 1]!;
    const previousLength = index ? bounds[index]! - bounds[index - 1]! : 0;
    // Use overlap only where both adjacent calls have room, never across a shot cut.
    const overlapSec = index && !shot.has(index) && previousLength + 0.5 <= max + epsilon && endSec - startSec + 0.5 <= max + epsilon && safe(startSec - 0.5) ? 0.5 : 0;
    startSec -= overlapSec;
    const durationSec = endSec - startSec;
    const referenceDuration = opts.hasReferences ? output.referenceSettings?.durationSec : undefined;
    const listed = referenceDuration ? [referenceDuration] : output.durations;
    const callSec = listed.length ? [...listed].sort((a, b) => a - b).find(value => value >= durationSec - epsilon) : output.step ? Math.ceil((durationSec - epsilon) / output.step) * output.step : durationSec;
    if (callSec === undefined || callSec > (output.max ?? Infinity) + epsilon) throw invalidInput(`The model cannot generate a ${durationSec.toFixed(2)} s piece.`, "Choose another model.");
    return { index, startSec, endSec, durationSec, callSec, overlapSec, shotCut: shot.has(index), ...(opts.hasSource ? { sourceCutOffsetsSec: hints.shots.filter(at => at > startSec + epsilon && at < endSec - epsilon).map(at => at - startSec).sort((a, b) => a - b) } : {}) };
  });
  return { version: 1, durationSec: opts.durationSec, pieces, ...(close.length ? { closeCuts: close } : {}) };
}
