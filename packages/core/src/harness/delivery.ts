/**
 * How a line is said, in a form that is safe to send to a model that makes the speech. A delivery note that
 * singles out a word ("emphasizing 'critical' with complete conviction") puts a quoted word outside the spoken line and
 * asks for stress on it; the model then says that word oddly, and words near it. The manner of the whole line is kept
 * (mood, pace, energy); what is said about one word is taken out. The spoken line itself is never touched.
 */

const QUOTED = /'[^']{1,60}'|"[^"]{1,60}"|‘[^’]{1,60}’|“[^”]{1,60}”/g;
/** Verbs that point at a word: with the quoted word gone they go too. */
const POINTS = /\b(?:(?:slightly|heavily|gently|firmly|clearly)\s+)?(?:emphasi[sz](?:e|es|ing)|stress(?:es|ing)?|punch(?:es|ing)?|hit(?:s|ting)?|lean(?:s|ing)? (?:in)?on|land(?:s|ing)? on|draw(?:s|ing)? out|stretch(?:es|ing)?|elongat(?:es|ing)|accent(?:s|ing)?|underlin(?:es|ing)|linger(?:s|ing)? on|pause(?:s|ing)? (?:before|after|on))\s*$/i;
/** What is left of a clause that was only about the word. */
const ABOUT_THE_WORD = /^(?:(?:is |are )?(?:delivered|said|spoken|read|given|treated|thrown away|tossed off)\b|as\b|like\b|to\b|for\b|and\b|or\b)/i;

/** One clause of a delivery note with anything said about a single word taken out; empty when nothing else was said. */
function withoutWordNotes(clause: string): string {
  if (!QUOTED.test(clause)) { QUOTED.lastIndex = 0; return clause.trim(); }
  QUOTED.lastIndex = 0;
  const parts = clause.split(QUOTED).map((part) => part.trim());
  // Before the first quoted word: the manner, less the verb that pointed at the word.
  const lead = parts[0]!.replace(POINTS, "").replace(/\b(?:the (?:word|words|phrase)|on)\s*$/i, "").trim();
  // After the last: kept when it is about the line ("with complete conviction"), dropped when it is about the word.
  const tail = parts[parts.length - 1]!.replace(/^[,;\s]+/, "");
  const rest = tail && !ABOUT_THE_WORD.test(tail) ? tail : "";
  return [lead, rest].filter(Boolean).join(" ").replace(/\s{2,}/g, " ").replace(/^(?:and|or|but|with a|on)\s*$/i, "").trim();
}

/**
 * A delivery note with no word singled out: no quoted word from the line, no capitals or asterisks for stress. Returns
 * the note as written when it has none of those.
 */
export function safeDelivery(delivery: string | null | undefined): string {
  const note = (delivery ?? "").trim().replace(/[.\s]+$/, "");
  if (!note) return "";
  const calm = note.replace(/\*+([^*]+)\*+/g, "$1").replace(/\b[A-Z]{3,}\b/g, (word) => word.toLowerCase());
  return calm.split(/\s*[,;]\s*/).map(withoutWordNotes).filter(Boolean).join(", ");
}

const LINKS = new Set(["with", "from", "into", "onto", "over", "under", "then", "than", "that", "this", "them", "they", "their", "very", "almost", "without", "while", "like"]);
/** The words of a note that say something, by how they begin: "quiet" and "quietly" are one. */
const said = (note: string) => (note.toLowerCase().match(/\p{L}{4,}/gu) ?? []).filter((word) => !LINKS.has(word)).map((word) => word.slice(0, 5));
/**
 * How a scripted line is said: its writer's own word on it, then what the plan adds and nothing it only says again. The plan's
 * note is written with the script in view, so it often starts from the same word: "quietly, quietly, without looking up".
 */
export function mannerOf(written: string | null | undefined, delivery: string | null | undefined): string {
  const own = (written ?? "").trim(), more = safeDelivery(delivery);
  if (!own || !more) return own || more;
  const has = new Set(said(own));
  return [own, ...more.split(/\s*,\s*/).filter((part) => !said(part).some((word) => has.has(word)))].join(", ");
}

/** Whether a delivery note singles out a word. */
export function singlesOutWord(delivery: string | null | undefined): boolean {
  const note = (delivery ?? "").trim();
  return safeDelivery(note) !== note.replace(/[.\s]+$/, "");
}

/** Where a voice comes from, as a note on a line may say it: "voice-over, a low croak". It is told on its own, and is no manner of speaking. */
const VOICE_OVER = /\bvoice[- ]?over\b/giu, FROM_THERE = /\b(?:from|heard) off[- ]?(?:screen|camera)\b/giu;
/** A part of a note that says only that. "Glancing off camera" and "to somebody off screen" are said by a person we see. */
const FROM_OFF = /^(?:(?:heard|said|spoken|speaking|calling|coming|from|in|as|an?)\s+)*(?:voice[- ]?over|off[- ]?(?:screen|camera)|v\.? ?o\.?|o\.? ?s\.?)$/iu;
const parts = (note: string) => note.split(/\s*[,;]\s*/).map((part) => part.trim()).filter(Boolean);
/** Whether a note says that nobody sees who speaks. */
export const saysHeardOff = (delivery: string | null | undefined): boolean => [VOICE_OVER, FROM_THERE].some((said) => (delivery ?? "").search(said) >= 0) || parts(delivery ?? "").some((part) => FROM_OFF.test(part));
/** The note without it: "a quiet voice-over with a smile" is a quiet voice with a smile. */
export const withoutWhence = (manner: string): string => (saysHeardOff(manner) ? parts(manner).filter((part) => !FROM_OFF.test(part)).map((part) => part.replace(VOICE_OVER, "voice").replace(FROM_THERE, " ").replace(/\s{2,}/g, " ").trim()).filter(Boolean).join(", ") : manner);

/** What the planner is told. */
export const DELIVERY_RULE = "A delivery note says how the whole line is said (mood, pace, energy). Never single out a word in it: no quoted word, no capitals, no \"emphasise\".";
