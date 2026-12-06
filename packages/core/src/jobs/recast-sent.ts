import type { IdentityMap } from "../persons/map.js";
import { recastBoundCast } from "../persons/presence.js";
import type { RecastReplacementReview } from "./recast-quality.js";

/**
 * What a Recast take sent and how each piece was checked, for the person to read on the take. A take that stops
 * says which shot failed; this is where the person sees the words the model was given for that piece and every shot's own
 * score, so a wrong result can be traced without opening anything else. Only words, counts and scores: never a link.
 */
export type RecastShotCheck = { fromSec: number; toSec: number; score: number | null; state: RecastReplacementReview["state"] };
export type RecastPieceSent = {
  piece: number; of: number; fromSec: number; toSec: number;
  /** The words sent for this piece, exactly as sent. Null while the piece is waiting. */
  words: string | null;
  /** How many pictures went with them. */
  pictures: number;
  check: { state: RecastReplacementReview["state"]; score: number | null; message: string; shots: RecastShotCheck[] } | null;
};
export type RecastSent = { pairing: string[]; pieces: RecastPieceSent[] };

/** Said where the cast is set, once there are two characters: what happens, in the person's terms. */
export const RECAST_PAIRING_RULE = "With two or more characters, Riff shows you who becomes whom before it starts. You can swap them there.";

const secs = (n: number) => (Math.round(n * 10) / 10).toFixed(1);
const ordinal = (n: number) => ["first", "second", "third", "fourth", "fifth", "sixth"][n - 1] ?? `number ${n}`;

/**
 * Who became whom, one line for each character, in the person's cast order. Recast pairs by place (the people seen longest,
 * left to right), which can differ from what the direction says ("the first man who appears"); the lines say the pairing in
 * the person's own terms (cast order, where the person stands and when they are first seen) so a difference shows on the
 * take, while it is still running. A character with no person to replace is said as that.
 */
export function recastPairing(map: IdentityMap): string[] {
  const bound = recastBoundCast(map);
  return map.characters.map((character, index) => {
    const who = `${character.name} (your ${ordinal(index + 1)} character)`;
    const subject = bound.find((row) => row.characterKey === character.key);
    const person = subject ? map.analysis.persons.find((row) => row.id === subject.personId) : undefined;
    if (!person) return `${who} replaces no one: no person was found for them.`;
    const first = person.observations[0];
    if (!first) return `${who} replaces the person about ${Math.round(Math.min(1, Math.max(0, person.firstClearX)) * 100)}% from the left when first seen clearly.`;
    const x = Math.round(Math.min(1, Math.max(0, (first.box[0] + first.box[2]) / 2)) * 100);
    return `${who} replaces the person ${x}% from the left at ${secs(first.tSec)} s.`;
  });
}

/** One row of the "Who becomes whom?" step: a character, and the clearest moment the person they replace is seen. */
export type RecastPairingPick = { key: string; name: string; personId: string | null; at: { tSec: number; box: [number, number, number, number] } | null };

/**
 * Who becomes whom, as the pictures to show before a take starts: every character in the person's cast order, with the
 * person bound to it by the same map the take uses, and the moment that person's face is clearest. A character with no
 * person, or a person never seen by face, has no moment.
 */
export function recastPairingPicks(map: IdentityMap): RecastPairingPick[] {
  const bound = recastBoundCast(map);
  return map.characters.map((character) => {
    const subject = bound.find((row) => row.characterKey === character.key);
    const person = subject ? map.analysis.persons.find((row) => row.id === subject.personId) : undefined;
    const clear = (person?.observations ?? []).filter((row) => row.faceBox);
    const best = [...clear].sort((x, y) => Number(Boolean(x.truncated)) - Number(Boolean(y.truncated)) || y.faceArea - x.faceArea || x.tSec - y.tSec)[0];
    return { key: character.key, name: character.name, personId: person?.id ?? null, at: best ? { tSec: best.tSec, box: [...(best.faceBox ?? best.box)] as [number, number, number, number] } : null };
  });
}

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** Pictures in a request: every link under a field named for an image, counted and never returned. */
function pictureCount(input: unknown, underImage = false): number {
  if (typeof input === "string") return underImage && /^https?:|^data:/.test(input) ? 1 : 0;
  if (Array.isArray(input)) return input.reduce<number>((sum, row) => sum + pictureCount(row, underImage), 0);
  if (!isRecord(input)) return 0;
  return Object.entries(input).reduce<number>((sum, [key, value]) => sum + pictureCount(value, underImage || /image|element|reference/i.test(key)), 0);
}

/** A take's checkpoint, read as what was sent. Null when the take has no pieces (it has not got that far). */
export function recastSent(checkpoint: unknown): RecastSent | null {
  if (!isRecord(checkpoint)) return null;
  const pairing = Array.isArray(checkpoint.pairing) ? checkpoint.pairing.filter((line): line is string => typeof line === "string") : [];
  const made = isRecord(checkpoint.videoPieces) ? checkpoint.videoPieces : null;
  const plan = isRecord(made?.plan) ? made.plan : isRecord(checkpoint.piecePlan) ? checkpoint.piecePlan : null;
  const rows = Array.isArray(plan?.pieces) ? plan.pieces.filter(isRecord) : [];
  const states = isRecord(made?.pieces) ? made.pieces : {};
  const pieces = rows.map((row, at): RecastPieceSent => {
    const index = typeof row.index === "number" ? row.index : at;
    const state = isRecord(states[String(index)]) ? (states[String(index)] as Record<string, unknown>) : {};
    const input = isRecord(state.input) ? state.input : null;
    const review = isRecord(state.replacementReview) ? state.replacementReview : null;
    const fromSec = typeof row.startSec === "number" ? row.startSec : 0;
    const toSec = typeof row.endSec === "number" ? row.endSec : fromSec + (typeof row.durationSec === "number" ? row.durationSec : 0);
    const shots = Array.isArray(review?.shots) ? review.shots.filter(isRecord).map((shot): RecastShotCheck => ({
      fromSec: Number(shot.fromSec) || 0, toSec: Number(shot.toSec) || 0,
      score: typeof shot.score === "number" ? shot.score : null,
      state: shot.state === "pass" || shot.state === "review" ? shot.state : "stop",
    })) : [];
    return {
      piece: index + 1, of: rows.length, fromSec, toSec,
      words: typeof input?.prompt === "string" ? input.prompt : null,
      pictures: pictureCount(input),
      check: review ? { state: review.state === "pass" || review.state === "review" ? review.state : "stop", score: typeof review.score === "number" ? review.score : null, message: typeof review.message === "string" ? review.message : "", shots } : null,
    };
  });
  return pairing.length || pieces.length ? { pairing, pieces } : null;
}
