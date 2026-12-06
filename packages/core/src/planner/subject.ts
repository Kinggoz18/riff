import { outfitNeed } from "./outfit.js";

/**
 * The thing a film is about. "A houseplant influencer", "a sneaker collector", "a coffee cart owner": the brief
 * makes an object the subject, and the film is only about it if it is seen. Left to the lines alone, a houseplant vlog
 * showed a pool, a shop and a diner with no plant. So the subject is kept like a prop of the film (one look, the same
 * wherever it appears) and is in the frame in most shots.
 */

/** A role built on a thing: "<thing> influencer". */
const ROLE = "(?:influencer|collector|enthusiast|lover|obsessive|reviewer|vlogger|blogger|youtuber|expert|nerd|fanatic|fan|seller|dealer|maker|restorer|whisperer|sommelier|critic|hoarder|addict|geek|guru)";
const SKIP = /^(?:a|an|the|my|her|his|their|your|our|famous|serious|young|old|local|new|big|small|self-styled|aspiring|professional|amateur|lifestyle|social|media|fashion|beauty|travel|fitness|food|tech|content|video|online|internet|tiktok|instagram|day|life)$/i;

/** The thing the brief makes the film's subject, in its own word; null when the brief is about no thing. */
export function briefSubject(brief: string): string | null {
  const text = brief.replace(/"[^"]*"|“[^”]*”/g, " ");
  const role = new RegExp(`\\b([A-Za-z][A-Za-z-]{2,})(?:\\s+([A-Za-z][A-Za-z-]{2,}))?\\s+${ROLE}s?\\b`, "i").exec(text);
  if (role) {
    // The one word the role is built on: the word before it says what kind of thing, not which thing.
    const word = role[2] ?? role[1]!;
    if (!SKIP.test(word)) return word.toLowerCase();
  }
  const about = /\b(?:obsessed with|devoted to|in love with|who (?:loves|collects|sells|restores|reviews))\s+(?:(?:her|his|their|a|an|the)\s+)?([A-Za-z][A-Za-z-]{2,}(?:\s+[A-Za-z][A-Za-z-]{2,})?)\b/i.exec(text);
  return about ? about[1]!.toLowerCase().replace(/s$/, "") : null;
}

/** The words a subject is seen by: itself, and the thing its name ends in ("houseplant" is seen as a "plant"). */
function seenAs(subject: string): RegExp {
  const last = subject.split(/\s+/).pop()!;
  const stems = new Set([subject, last]);
  // A closed compound: its last part of five letters or more that is a word on its own ("houseplant" -> "plant").
  for (const tail of ["plant", "board", "shoe", "book", "bike", "car", "cake", "bread", "cheese", "coffee", "tea", "wine", "watch", "camera", "guitar", "record", "sneaker", "knife", "candle", "flower", "bird", "fish", "doll", "robot", "phone", "lamp", "chair", "clock", "hat", "bag"]) if (last.length > tail.length && last.endsWith(tail)) stems.add(tail);
  return new RegExp(`\\b(?:${[...stems].map((stem) => stem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "i");
}

/** Whether a shot's picture words (its spoken lines left out) put the subject in the frame. */
export function showsSubject(prompt: string, subject: string): boolean {
  return seenAs(subject).test(prompt.replace(/"[^"]*"|“[^”]*”/g, " "));
}

/** The shots (from 1) that show the subject. */
export function subjectShots(prompts: readonly string[], subject: string): number[] {
  return prompts.flatMap((prompt, i) => (showsSubject(prompt, subject) ? [i + 1] : []));
}

/** How much of a film shows its subject, at the least: more than half its shots. */
export const SUBJECT_SHARE = 0.5;

/** What is wrong, in plain words, when a film about a thing rarely shows it; null when it is seen enough. */
export function subjectProblem(prompts: readonly string[], subject: string): string | null {
  const seen = subjectShots(prompts, subject).length;
  if (!prompts.length || seen > prompts.length * SUBJECT_SHARE) return null;
  return `The film is about ${article(subject)} ${subject}, but only ${seen} of ${prompts.length} shots show one: the rest only speak of it. Put ${article(subject)} ${subject} in the frame where the shot's line is about it.`;
}

const article = (word: string) => (/^[aeiou]/i.test(word) ? "an" : "a");

/**
 * The plan with its subject in the frame in more than half its shots. Shots that already show it are left alone; the
 * rest gain one plain line, earliest first, until enough do. A shot where the person swims, washes or sleeps is passed
 * over while another can take it. Returns the same list when the subject is seen enough or the brief has none.
 */
export function withSubjectSeen<S extends { prompt: string }>(shots: readonly S[], subject: string | null, who: (shot: S) => string | null = () => null): { shots: S[]; added: number[] } {
  if (!subject || !shots.length) return { shots: [...shots], added: [] };
  const shown = new Set(subjectShots(shots.map((shot) => shot.prompt), subject).map((n) => n - 1));
  const wanted = Math.floor(shots.length * SUBJECT_SHARE) + 1;
  if (shown.size >= wanted) return { shots: [...shots], added: [] };
  const missing = shots.map((_shot, i) => i).filter((i) => !shown.has(i));
  const order = [...missing.filter((i) => !outfitNeed(shots[i]!.prompt)), ...missing.filter((i) => outfitNeed(shots[i]!.prompt))];
  const add = new Set(order.slice(0, wanted - shown.size));
  return {
    shots: shots.map((shot, i) => {
      if (!add.has(i)) return shot;
      const name = who(shot);
      return { ...shot, prompt: `${shot.prompt.trim()} ${name ? `${name} has ${article(subject)} ${subject} with them, clear in the frame.` : `${article(subject)[0]!.toUpperCase()}${article(subject).slice(1)} ${subject} is clear in the frame.`}` };
    }),
    added: [...add].sort((a, b) => a - b).map((i) => i + 1),
  };
}

/** What the planner is told. */
export const SUBJECT_RULE = "When the brief is about a thing (a houseplant influencer, a sneaker collector), that thing is the film's subject: give it one look and put it in the frame in most shots, not only in what is said.";
