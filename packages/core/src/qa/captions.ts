import type { ShotAngle } from "../harness/spec.js";
import { spokenWords, textPieces } from "../harness/spoken.js";
import { saySeconds, voicesAt } from "../planner/angles.js";
import { placeCaptions, type Span } from "./sound.js";

/** The most words a viewer reads at a glance, and the most letters: long words take the lines that short ones would. */
export const CAPTION_WORDS = 6;
const CAPTION_LETTERS = 44;
/** A full stop that ends no sentence: after a title or an initial. */
const ABBREVIATED = /^["“'‘(]*(?:Mr|Mrs|Ms|Dr|St|Prof|Sr|Jr|vs|No|\p{Lu})\.$/u;
const SENTENCE_ENDS = /[.!?…]["”'’)\]]*$/, STARTS_ONE = /^["“'‘(\[¿¡]*[\p{Lu}\p{N}]/u, PAUSES = /[,;:…—–-]["”'’)\]]*$/;
/** A word that leans on the one after it. A caption that ends on one stops in the middle of a thought. */
const LEANS = /^(?:an?|the|my|your|his|her|its|our|their|this|these|those|every|each|some|any|no|not|very|just|only|to|of|in|on|at|by|for|from|with|into|about|and|or|but|nor|if|as|than|when|while|because|what|who|which|whose|how|where|is|are|was|were|be|been|am|do|does|did|have|has|had|will|would|can|could|should|i|he|she|we|they)$/i;

/** Words a new thought begins on: a caption is best parted before one of these. */
const JOINS = /^(?:and|but|or|nor|so|because|then|when|while|if|until|unless|that|which|who|where)$/i, PLACES = /^(?:in|on|at|by|for|from|with|into|after|before|over|under|through|between|without|like)$/i;

const letters = (words: readonly string[]) => words.reduce((sum, word) => sum + word.length + 1, -1);

/** A sentence in as few parts as it needs, near the same length, parted at a pause where it has one and never after a word that leans on the next. */
function partsOf(words: readonly string[], most: number): string[] {
  const fits = (from: number, to: number) => to - from === 1 || (to - from <= most && letters(words.slice(from, to)) <= CAPTION_LETTERS);
  for (let count = Math.max(1, Math.ceil(words.length / most)); count <= words.length; count += 1) {
    const even = words.length / count;
    // The best way to share the first `to` words over `k` parts: what it costs, and where its last part starts.
    let best: Array<{ cost: number; cuts: number[] } | null> = words.map(() => null);
    /** How well a caption may end after the word at `to`: at a pause, before a new thought, and never on a word that leans on the next. */
    const parted = (to: number) => (to === words.length ? 0 : PAUSES.test(words[to - 1]!) ? -2.5 : LEANS.test(words[to - 1]!) ? 4 : JOINS.test(words[to]!) ? -2.5 : PLACES.test(words[to]!) ? -2.2 : 0);
    const cost = (from: number, to: number) => Math.abs(to - from - even) + parted(to) + (to - from === 1 ? 2 : 0);
    best = best.map((_none, i) => (fits(0, i + 1) ? { cost: cost(0, i + 1), cuts: [0] } : null));
    for (let k = 2; k <= count; k += 1) {
      best = best.map((_none, i) => {
        let kept: { cost: number; cuts: number[] } | null = null;
        for (let from = 1; from <= i; from += 1) {
          const before = best[from - 1];
          if (!before || !fits(from, i + 1)) continue;
          const all = before.cost + cost(from, i + 1);
          if (!kept || all < kept.cost) kept = { cost: all, cuts: [...before.cuts, from] };
        }
        return kept;
      });
    }
    const found = best.at(-1);
    if (found) return found.cuts.map((from, i) => words.slice(from, found.cuts[i + 1] ?? words.length).join(" "));
  }
  return [words.join(" ")];
}

/**
 * What is said, in captions short enough to be read at a glance. Each sentence is its own, unless two short ones fit in one; a
 * longer one is parted evenly, where it pauses or a new thought begins, so none is left with its last word alone. Writing with no spaces between its words
 * is filled up from its start and broken between its phrases.
 */
export function captionPieces(text: string, most = CAPTION_WORDS): string[] {
  const whole = text.replace(/\s+/g, " ").trim(), pieces = textPieces(whole).filter((piece) => piece.text);
  if (!whole) return [];
  if (pieces.some((piece, i) => i > 0 && !piece.gap)) {
    const out: string[] = [];
    for (const piece of pieces) {
      const last = out[out.length - 1], longer = last === undefined ? "" : `${last}${piece.gap}${piece.text}`;
      if (longer && spokenWords(longer) <= most && !/[。！？]$/.test(last!)) out[out.length - 1] = longer;
      else out.push(piece.text);
    }
    return out;
  }
  const words = whole.split(" "), sentences: string[][] = [[]];
  words.forEach((word, i) => {
    sentences.at(-1)!.push(word);
    const next = words[i + 1];
    if (next && SENTENCE_ENDS.test(word) && !ABBREVIATED.test(word) && STARTS_ONE.test(next)) sentences.push([]);
  });
  const out: Array<{ text: string; open: boolean }> = [];
  for (const sentence of sentences) {
    const last = out.at(-1), both = last?.open ? [...last.text.split(" "), ...sentence] : null;
    if (both && both.length <= most && letters(both) <= CAPTION_LETTERS) { last!.text = both.join(" "); continue; }
    const parts = partsOf(sentence, most);
    // Only whole sentences share a caption: the end of a parted one is never given the start of the next.
    out.push(...parts.map((part) => ({ text: part, open: parts.length === 1 })));
  }
  return out.map((row) => row.text);
}

/**
 * The turn of each line of a clip that is cut between angles, in ms from its start: from where the angle it is said in opens to the
 * next line's turn, or to the end.
 */
export function lineTurns(shot: { angles: readonly ShotAngle[]; dialogue: ReadonlyArray<{ who: string; line: string }> }, clipMs: number, pace?: number | null): Span[] {
  const starts = voicesAt(shot, shot.dialogue.map((_row, i) => i), shot.dialogue.map((row) => Math.round(saySeconds([row.line], pace) * 1000)), clipMs, { breathMs: 0, gapMs: 100 });
  return starts.map((from, i) => [from, Math.max(from + 1, starts[i + 1] ?? clipMs)] as Span);
}

/** In finished clips most lines start within a second of the angle they are written in, so a caption waits that long for the last word. */
const MAY_START_LATE_MS = 900;
/** The least a caption is on screen, where nothing comes after it sooner. */
const CAPTION_LEAST_MS = 900;

/** Where a line is heard in its turn: on the speech measured there, or, where a voice could not be told from the other sounds, for as long as it takes to say. */
function heardIn(turn: Span, sayMs: number, speech: readonly Span[]): Span[] {
  const here = speech.map(([from, to]) => [Math.max(from, turn[0]), Math.min(to, turn[1])] as Span).filter(([from, to]) => to - from >= 80);
  const heard = here.reduce((sum, [from, to]) => sum + to - from, 0);
  // Far less than the line takes is not the line, and far more is the room, the music or the action with it.
  return heard >= sayMs / 2 && heard <= (sayMs + MAY_START_LATE_MS) * 1.6 ? here : [[turn[0], Math.min(turn[1], turn[0] + Math.max(CAPTION_LEAST_MS, sayMs + MAY_START_LATE_MS))]];
}

/**
 * The captions of a clip that speaks for itself, on its own timeline. With the turn of each line known, a line shows in the angle it
 * is said in, and never before: a reveal is not told while it is still to come. Without them the lines share what is heard.
 */
export function captionsOf(lines: readonly string[], speech: readonly Span[], lengthMs: number, turns?: ReadonlyArray<Span | null> | null): Array<{ text: string; startMs: number; endMs: number }> {
  const shown = (pieces: readonly string[], spans: readonly Span[]) => placeCaptions(pieces, spans, lengthMs).map(([startMs, endMs], i) => ({ text: pieces[i]!, startMs, endMs: Math.min(lengthMs, endMs) }));
  const rows = !turns ? shown(lines.flatMap((line) => captionPieces(line)), speech) : lines.flatMap((line, i) => {
    const turn = turns[i];
    return turn && turn[1] - turn[0] >= 200 ? shown(captionPieces(line), heardIn(turn, Math.round(saySeconds([line]) * 1000), speech)) : [];
  });
  return rows.map((row, i) => ({ ...row, endMs: Math.max(row.endMs, Math.min(row.startMs + CAPTION_LEAST_MS, rows[i + 1]?.startMs ?? lengthMs)) })).filter((row) => row.endMs > row.startMs);
}
