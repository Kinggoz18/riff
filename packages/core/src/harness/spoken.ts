/**
 * Spoken lines in any language. Japanese, Chinese and Thai put no space between words, so counting what lies between spaces
 * reads a whole line as one word: a shot was then made too short for its line, and its caption was never broken.
 */

const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}ー]/u;
/** Letters of the scripts written with no space between words. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
/** These scripts spell a word with many letters, so their words are found in a dictionary and not by counting letters. */
const SPELLED = /[\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\p{M}]+/gu;
/** Small kana change the sound before them and take no time of their own; the small tsu and the long mark do. */
const NO_TIME = /[ゃゅょぁぃぅぇぉゎャュョァィゥェォヮ]/;

/**
 * What one letter takes to say, in English words. Measured with one text-to-speech maker's voices at their usual pace:
 * English 3.6 words a second, Japanese 6.5 sounds, Chinese 4.7 characters, Thai 3.2 words. A kanji is nearly two sounds.
 */
const KANA_WORDS = 0.55, KANJI_WORDS = 1, HANZI_WORDS = 0.8;

let segmenter: Intl.Segmenter | null = null;
const segments = (text: string) => [...(segmenter ??= new Intl.Segmenter(undefined, { granularity: "word" })).segment(text)];

/**
 * How many words a line takes the time of, so one pace in words a second fits every language. Text written with spaces is
 * its words, exactly; other text is counted by its sounds. At least 1 when anything is said.
 */
export function spokenWords(text: string): number {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  if (!UNSPACED.test(text)) return tokens.length;
  const han = KANA.test(text) ? KANJI_WORDS : HANZI_WORDS;
  let words = 0;
  for (const token of tokens) {
    if (!UNSPACED.test(token)) { words += 1; continue; }
    for (const letter of token) words += NO_TIME.test(letter) ? 0 : KANA.test(letter) ? KANA_WORDS : /\p{Script=Han}/u.test(letter) ? han : 0;
    for (const run of token.match(SPELLED) ?? []) words += segments(run).filter((piece) => piece.isWordLike).length;
    // A name or a number in other letters is a word, as it is anywhere else.
    words += token.match(/[\p{Script=Latin}\p{Nd}]+/gu)?.length ?? 0;
  }
  return Math.max(1, Math.round(words));
}

/** Two pieces of one line put back together, with a space only where the writing has one. */
export function joinSpoken(before: string, after: string): string {
  if (!before || !after) return before || after;
  return `${before}${/[。！？、，；：」』）]$/.test(before) || UNSPACED.test([...after][0]!) ? "" : " "}${after}`;
}

/** Whether a letter is drawn as wide as it is tall, as Japanese, Chinese and Korean ones and their marks are. */
export const wideLetter = (letter: string): boolean => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}ー\u3000-\u303F\uFF01-\uFF60]/u.test(letter) && !/[\uFF61-\uFF9F]/.test(letter);

/** A word with its endings is kept whole up to this many letters, so writing in hiragana alone can still be broken. */
const LONGEST_PIECE = 8;

/**
 * A text in the pieces a line of it may be broken between, each with the space that stands before it (none inside writing
 * that has no spaces). A closing mark stays with the word before it and an opening one with the word after it. So do the
 * hiragana that end a Japanese word or follow it ("見せ" and "ない", "過ち" and "を"): a line never starts on them.
 */
export function textPieces(text: string): Array<{ gap: string; text: string }> {
  return text.split(" ").flatMap((token) => {
    if (!UNSPACED.test(token)) return [{ gap: " ", text: token }];
    const out: string[] = [];
    let opening = "";
    for (const { segment } of segments(token)) {
      if (/^[\p{Ps}\p{Pi}]+$/u.test(segment)) { opening += segment; continue; }
      const last = out[out.length - 1];
      const ending = last !== undefined && /^\p{Script=Hiragana}+$/u.test(segment) && /[\p{L}ー]$/u.test(last) && last.length + segment.length <= LONGEST_PIECE;
      if (last !== undefined && !opening && (ending || !/[\p{L}\p{N}]/u.test(segment))) out[out.length - 1] = `${last}${segment}`;
      else { out.push(`${opening}${segment}`); opening = ""; }
    }
    if (opening) out.push(opening);
    return out.map((piece, i) => ({ gap: i ? "" : " ", text: piece }));
  });
}

/**
 * A text in lines that each fit. A word longer than a line stays whole on its own line; writing without spaces is broken
 * between its letters there, and a closing mark never starts a line.
 */
export function wrapLines(text: string, fits: (line: string) => boolean): string[] {
  const lines: string[] = [];
  let line = "";
  for (const piece of textPieces(text)) {
    const next = line ? `${line}${piece.gap}${piece.text}` : piece.text;
    if (!line || fits(next)) line = next;
    else { lines.push(line); line = piece.text; }
    while (UNSPACED.test(line) && !fits(line)) {
      const letters = [...line];
      let at = letters.length - 1;
      while (at > 1 && !fits(letters.slice(0, at).join(""))) at -= 1;
      while (at > 1 && !/[\p{L}\p{N}]/u.test(letters[at]!)) at -= 1;
      if (at < 1) break;
      lines.push(letters.slice(0, at).join(""));
      line = letters.slice(at).join("");
    }
  }
  if (line) lines.push(line);
  return lines;
}

/**
 * The language lines are written in, as far as their letters tell: named where the letters belong to one language, "other"
 * for letters several languages share, and null for Latin letters or none, which say nothing about it.
 */
export function writtenLanguage(text: string): "Japanese" | "Korean" | "Thai" | "other" | null {
  const letters = text.match(/\p{L}/gu) ?? [];
  const latin = letters.filter((letter) => /\p{Script=Latin}/u.test(letter)).length;
  if (!letters.length || latin * 2 > letters.length) return null;
  if (KANA.test(text)) return "Japanese";
  if (/\p{Script=Hangul}/u.test(text)) return "Korean";
  return /\p{Script=Thai}/u.test(text) ? "Thai" : "other";
}
