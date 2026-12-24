
/**
 * Whether a film is a fight by its writer's own words. A person may choose the genre; most do not, and a pasted script says
 * plainly enough what it is. Told nothing, every step staged a battle as a talk: single still views that begin and end at rest.
 * A chase, a match and the other kinds that move are read in `kind.ts`.
 *
 * It is read narrowly. A story with one shove in it, a quarrel, a food fight or a battle with the flu is not a fight, and is
 * planned as it always was.
 */

import { toldAs } from "./told.js";

/** What the words call the film, or a scene of it. */
const NAMED = /\b(?:(?:(?:epic|final|crossover|anime|street|sword|gun|fist|knife|boss|martial[- ]arts|kung[- ]?fu|samurai|superhero|cinematic|one[- ]on[- ]one)[- ])+(?:fight|battle|duel|showdown|combat|brawl)|(?:fight|battle|action|combat)[- ](?:scenes?|sequences?|film|movie|short|animation|choreography)|sword ?fight|fist ?fight|gun ?fight|shoot[- ]?out|martial[- ]arts|duel(?:s|ling|ing)?|to the death)\b/gi;
/** Two sides that fight: "two samurai fight", "a knight battles a dragon". */
const FIGHTS = /\b(?:fights?|battles?|duels?|brawls?|clash(?:es)?)\b(?! (?:back|for|over|off|through|with (?:a|the|his|her|their) (?:cold|flu|conscience|feelings?|hangover))\b)/gi;
/** What makes the same words something else. */
const NOT_A_FIGHT = /\b(?:food|pillow|snowball|water|rap|dance|bidding|legal|court|custody|word|play|cat) (?:fights?|battles?)\b|\bbattl\w+ (?:with |against )?(?:cancer|depression|addiction|the (?:flu|cold|bulge)|insomnia|anxiety)\b|\bfights? (?:back|for|over|off)\b|\bpenalty shoot[- ]?outs?\b|\b(?:nobody|no one|never|without) (?:a )?fight(?:s|ing)?\b|\bno fight(?:s|ing)?\b/gi;

/** A blow, a guard, or what one does to a body or a place: the sentences a fight is written in. */
const BLOW = /\b(?:punch(?:es|ed)?|kicks?|slash(?:es|ed)?|stabs?|strikes?|struck|slams?|smash(?:es|ed)?|headbutts?|uppercuts?|tackles?|parr(?:y|ies|ied)|blocks?|dodges?|evades?|ducks (?:under|away|a|the)|counters?|lunges?|charges|attacks?|swings (?:his|her|their|its|the|a|at)|clash(?:es)?|collides?|(?:is |are |gets? )?(?:thrown|hurled|launched|knocked|flung|blasted|sent flying)(?: \w+){0,2}|crash(?:es)? (?:into|through)|knocks? \w+|impales?|pierces?|cuts? (?:\w+ ){0,2}(?:apart|in (?:two|half)|down)|explo(?:des?|sion)|shock ?waves?|drives (?:his|her|their|its|the) \w+ (?:through|into)|connects?|fires (?:at|a|his|her|their)|shoots?)\b/i;

/** What a blow lands on. A shot that hits "the back of the net" or "the side netting" lands on nobody. */
const BODY = String.raw`(?:face|jaw|cheek|chin|nose|mouth|head|temple|forehead|skull|ribs?|chest|stomach|belly|gut|side|back|spine|shoulders?|throat|neck|knees?|guard|armou?r)(?! (?:of|net|netting|door|garden|room|office|street|yard|seat|row|wall|pocket|post|pads?|bags?|mask)\b)`;
const LIMB = String.raw`(?:fists?|elbows?|knees?|heels?|boots?|foot|shins?|forehead|shoulder|punch|uppercut|hook|jab|kick|blow|staff|sword|blade|spear|axe|club|hammer)`;
const SOMEBODY = String.raw`(?:him|her|them|\p{Lu}\p{L}+)`;
/**
 * The same blow told by its limb, its path and where it lands, the way a fight is best written and the planner is asked to write
 * one: "his fist sinks into her ribs", "she drives the staff at his temple", "he hurls him down at the street". Nothing in it is
 * one of the verbs above, so a script that choreographs every move read as a story in which hardly anybody is hit.
 */
const LANDED = new RegExp([
  String.raw`\b${LIMB}\b[^.,;\n]{0,45}?\b(?:lands?|sinks?|goes|cracks?|comes down|comes straight|smacks?|rakes?)\b[^.,;\n]{0,30}?\b(?:at|in|into|on|under|through|across|along)\b[^.,;\n]{0,24}?\b${BODY}`,
  String.raw`\b(?:hits?|rams?|thrusts?|drives?|cuts|swings|aims|smacks?|jabs?|puts? (?:a|an|his|her|their|its) (?:left|right|fist|elbow|knee|heel|boot|forehead))\b[^.,;\n]{0,40}?\b(?:at|in|into|through|for|across)\b (?:his|her|their|its|the|\p{Lu}\p{L}+['’]s) (?:\p{L}+ ){0,2}?${BODY}`,
  String.raw`\b(?:throws?|hurls?|flings?|rams?|knocks?|tears?) ${SOMEBODY}\b[^.,;\n]{0,20}?\b(?:backwards?|through|into|across|down|aside|spinning|flying|off (?:his|her|their|its) feet)\b`,
  String.raw`\bsends? ${SOMEBODY}\b(?: \p{L}+){0,2}? (?:flying|skidding|spinning|tumbling|sprawling|rolling|crashing|reeling|backwards)\b`,
  String.raw`\b(?:knocked|lifted|torn|thrown|blown|lifts?|knocks?|takes?) (?:${SOMEBODY} )?(?:clean |right |straight |backwards )?off (?:his|her|their|its) feet\b`,
].join("|"), "u");

/** The words without what people say: a threat is not a blow. */
const directions = (text: string) => text.replace(/["“][^"”]*["”]/g, " ");

/** How many sentences of a text show a blow, and how many there are. */
export function blowsIn(text: string): { blows: number; sentences: number } {
  // A script's scene headings, titles and speaker rows say nothing of what happens.
  const rows = directions(text).split(/\n+/).filter((row) => row.trim() && !/^\s*(?:INT|EXT|INT\.?\/EXT)\b/.test(row) && !/^\s*[\p{Lu}\d][\p{Lu}\d .'’-]{1,40}(?:\([^)]*\))?\s*:?\s*$/u.test(row));
  const sentences = rows.flatMap((row) => row.split(/(?<=[.!?;])\s+/)).filter((part) => /\p{L}{3}/u.test(part));
  return { blows: sentences.filter((part) => BLOW.test(part) || LANDED.test(part)).length, sentences: sentences.length };
}

/**
 * The fewest blows a script shows before it is read as a fight, and the least share of its sentences they are. A story with one
 * slap or one crash in it has one or two in forty sentences; a script written as a fight has one in every six to sixteen.
 */
const SCRIPT_BLOWS = 5, SCRIPT_SHARE = 0.06;

/** Where a script's scenes begin. What stands above them (who everyone is, how it sounds) is about the film and not what happens in it. */
const FIRST_SCENE = /^\s*(?:INT|EXT|INT\.?\/EXT)\b/m;

/** Whether these words, a one-line idea or a whole script, are of a fight. */
export function readsAsFight(text: string): boolean {
  const said = directions(text).replace(NOT_A_FIGHT, " ");
  const { blows, sentences } = blowsIn(said.slice(Math.max(0, said.search(FIRST_SCENE))));
  const named = [...said.matchAll(NAMED)].length, fights = [...said.matchAll(FIGHTS)].length;
  // A few lines: the idea says what the film is. "A kung-fu showdown", "two samurai duel on a frozen lake".
  if (sentences <= 6) return named > 0 || fights > 0 && blows + fights >= 1 && !/\b(?:argu|quarrel|debat|confess)\w*/i.test(said);
  // A script or a long text has to show it, whatever it is called.
  return (blows >= SCRIPT_BLOWS && blows / sentences >= SCRIPT_SHARE) || toldAs(text) === "action";
}
