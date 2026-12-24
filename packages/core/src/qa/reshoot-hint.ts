export type QaAxis = "identity" | "style" | "motion";

const IDENTITY = "Keep the character's face, hair and outfit as in the reference images.";
const MOTION = "Slow, steady, natural movement.";
/** Asked of a take that hardly moved. The line above is for one that jittered or warped, and made a still one stiller. */
export const LIVING = "Living movement from the first frame to the last: people breathe, shift and act, and hair, cloth and light move with them.";

/** The lowest axis; ties go to identity, then style, then motion. */
export function weakestAxis(scores: { identity: number; style: number; motion: number }): QaAxis {
  const order: QaAxis[] = ["identity", "style", "motion"];
  return order.reduce((worst, axis) => (scores[axis] < scores[worst] ? axis : worst), order[0]!);
}

/** `motion` is what a kind of film that has its own asks for (`GenreCraft.livelier`): a fight is not steadied, nor is a take that stood still. */
export function reshootClause(axis: QaAxis, stylePhrase: string | null, motion: string | null = null): string | null {
  if (axis === "identity") return IDENTITY;
  if (axis === "motion") return motion ?? MOTION;
  const phrase = stylePhrase?.trim();
  return phrase ? `${phrase.replace(/[.\s]+$/, "")}.` : null;
}

function stripHints(prompt: string, stylePhrase: string | null, motion: string | null): string {
  let out = prompt.trimEnd();
  const known = [IDENTITY, MOTION, LIVING, motion, stylePhrase ? `${stylePhrase.trim().replace(/[.\s]+$/, "")}.` : null].filter((c): c is string => Boolean(c));
  let changed = true;
  while (changed) {
    changed = false;
    for (const clause of known) {
      if (out.endsWith(` ${clause}`)) {
        out = out.slice(0, -clause.length - 1).trimEnd();
        changed = true;
      }
    }
  }
  return out;
}

/**
 * Append one clause for the weakest axis. A clause from an earlier reshoot is replaced, not stacked.
 * When the clause would push the prompt over `cap`, the prompt is returned unchanged.
 */
export function applyReshootHint(prompt: string, axis: QaAxis, opts: { stylePhrase: string | null; cap: number; motion?: string | null }): string {
  const clause = reshootClause(axis, opts.stylePhrase, opts.motion);
  const base = stripHints(prompt, opts.stylePhrase, opts.motion ?? null);
  if (!clause) return base;
  const next = `${base} ${clause}`;
  return next.length <= opts.cap ? next : prompt;
}

/** A new seed for the next take, unless the sequence fixes it for continuity. */
export function reshootSeed(seed: number | null, take: number, fixed: boolean): number | null {
  if (fixed || seed === null) return seed;
  return (seed + 7919 * Math.max(1, take)) % 2_147_483_647;
}
