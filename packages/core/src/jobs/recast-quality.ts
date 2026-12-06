/** Whole-appearance score, independent of face cosine and cast placement. */
export const RECAST_REPLACEMENT_STOP_FLOOR = 50;
export type RecastReplacementReview = {
  score: number | null; state: "pass" | "review" | "stop"; message: string;
  /** Each shot's own result, in time order, kept so the take can show it. Set by `worstShotReview`. */
  shots?: Array<{ fromSec: number; toSec: number; score: number | null; state: "pass" | "review" | "stop" }>;
};
export function recastReplacementReview(score: number | null, reviewFloor = 70, motionScore = 100, othersScore: number | null = null): RecastReplacementReview {
  // Someone who was not to be changed was changed: a stop of its own, said in its own words.
  if (othersScore !== null && Number.isFinite(othersScore) && othersScore >= 0 && othersScore < RECAST_REPLACEMENT_STOP_FLOOR) return { score: Math.round(othersScore), state: "stop", message: `Someone who was not to be changed was changed (${Math.round(othersScore)}/100 for leaving the others alone, below the minimum of 50).` };
  score = score === null || !Number.isFinite(score) || score < 0 || score > 100 || !Number.isFinite(motionScore) || motionScore < 0 || motionScore > 100 ? null : Math.min(score, motionScore);
  if (score === null || !Number.isFinite(score) || score < 0 || score > 100) return { score: null, state: "stop", message: "The replacement could not be checked. Review this piece or reshoot." };
  if (score < RECAST_REPLACEMENT_STOP_FLOOR) return { score, state: "stop", message: `Replacement score ${score}/100 is below the minimum of 50. The requested appearance or source motion was not applied well enough.` };
  if (score < Math.max(RECAST_REPLACEMENT_STOP_FLOOR, reviewFloor)) return { score, state: "review", message: "The replacement is recognizable but needs your review before HD." };
  return { score, state: "pass", message: "" };
}
export const RECAST_REPLACEMENT_PROMPT = 'Return JSON only: {"identity":0,"style":0,"motion":0,"others":100}. Score each 0 to 100. For identity, evaluate replacement appearance across ALL visible mapped subjects against their stills: body shape, wardrobe, materials, proportions, hair and face. Report the LOWEST visible subject replacement score, not an average and not face similarity alone. Ignore which source subject received which still; placement is checked separately. Judge only features visible in each reference; a head-only still does not require invented clothing or anatomy. When a full still specifies a different body or wardrobe, retaining original clothing or bodies with only a changed face must score below 50. Recognizable but imperfect full replacements score 50 to 69; strong full replacements 70 to 100. Use the separately labelled original source samples to check who should be present and to detect retained original clothing; never score source samples as generated output. A subject present in the source but missing from generated output must score below 50. Ignore only subjects genuinely absent from the source window. When the source samples of this window show none of the mapped subjects at all (an empty place, a vehicle, other people only), there is nobody to replace: score identity 100 unless the generated output adds a person or a mapped character who is not in the source. style evaluates requested style; motion evaluates fidelity to the labelled source action, timing, camera and blocking; an unrelated performance, static pose or missing moving subject must score below 50. others is how unchanged every person who is NOT a mapped subject is, against the same person in the original source samples: 100 when their face, body and clothes are as in the source or when there is no such person, under 50 when any of them was changed. No other keys.';

/** Score only the change requested by the selected mode. */
export function recastReplacementPrompt(mode: import("./recast.js").RecastMode, role: import("./recast.js").RecastReplaceRole): string {
  if (mode === "transfer" || (mode === "swap" && role === "character")) return RECAST_REPLACEMENT_PROMPT;
  const target = mode === "restyle"
    ? "the requested colours, materials and style only; preserve original identities, anatomy, wardrobe design and markings"
    : role === "outfit" ? "the requested outfit, clothing colours and materials only; preserve the original face and anatomy"
      : "the requested product or object appearance only; preserve the original people";
  return `Return JSON only: {"identity":0,"style":0,"motion":0,"others":100}. Score each 0 to 100. For identity score ${target}. Compare all visible mapped subjects to their stills and the user request; report the LOWEST visible subject score. Use labelled source samples only for presence and what must be preserved; score generated samples only. Failure to apply the requested change, or an expected subject missing, must score below 50. Recognizable but imperfect change scores 50–69; strong change 70–100. Do not penalize preservation required by this mode. Placement is checked separately. style scores style and motion scores source action, timing, camera and blocking; unrelated motion or a static pose must score below 50. others is how unchanged every person who is NOT a mapped subject is, against the same person in the original source samples: 100 when their face, body and clothes are as in the source or when there is no such person, under 50 when any of them was changed. No other keys.`;
}

export function recastCheckMap(map: import("../persons/map.js").IdentityMap, mode: import("./recast.js").RecastMode | undefined, role: import("./recast.js").RecastReplaceRole | undefined): import("../persons/map.js").IdentityMap {
  if (mode !== "restyle" && !(mode === "swap" && role !== "character")) return map;
  return { ...map, characters: map.characters.map(character => {
    const binding = map.bindings.find(row => row.characterKey === character.key);
    const source = map.analysis.persons.find(person => person.id === binding?.personId);
    return { ...character, embeddings: source?.embeddings ?? [] };
  }) };
}

/**
 * One review for a piece from the review of each of its shots: the worst shot decides, and its message says which shot, so
 * a piece whose first shot is right and third is wrong is not one number.
 */
export function worstShotReview(reviews: ReadonlyArray<{ fromSec: number; toSec: number; review: RecastReplacementReview }>): RecastReplacementReview {
  const rank = (state: RecastReplacementReview["state"]) => (state === "stop" ? 0 : state === "review" ? 1 : 2);
  const order = [...reviews].sort((a, b) => rank(a.review.state) - rank(b.review.state) || (a.review.score ?? -1) - (b.review.score ?? -1));
  const worst = order[0];
  if (!worst) return recastReplacementReview(null);
  const shots = reviews.map((row) => ({ fromSec: row.fromSec, toSec: row.toSec, score: row.review.score, state: row.review.state }));
  if (reviews.length < 2 || worst.review.state === "pass") return { ...worst.review, shots };
  const secs = (n: number) => (Math.round(n * 10) / 10).toFixed(1);
  const name = (row: (typeof reviews)[number]) => `Shot ${reviews.indexOf(row) + 1} of ${reviews.length} in this piece (${secs(row.fromSec)} to ${secs(row.toSec)} s)`;
  const fine = reviews.filter((row) => row.review.state === "pass").length;
  // Every shot that did not pass is named with its own score, in time order after the worst: the lowest score is not always
  // the shot a person would point at (for example, an empty shot scored 0 and the car shot that really failed was not named).
  const also = reviews.filter((row) => row !== worst && row.review.state !== "pass").map((row) => `${name(row)} ${row.review.score === null ? "could not be checked" : `scored ${row.review.score}/100`}${row.review.state === "review" ? " (needs your review)" : ""}.`);
  return { ...worst.review, shots, message: [`${name(worst)}: ${worst.review.message}`, ...(also.length ? [`Also: ${also.join(" ")}`] : []), ...(fine ? [`${fine === 1 ? "1 other shot" : `${fine} other shots`} in the piece passed.`] : [])].join(" ") };
}
