import { withoutSpeech } from "../harness/dialogue.js";
import { readsAsFight } from "./fight.js";
import { genreOf } from "./genres.js";
import { inAdSections } from "./script.js";
import { oneSpaced } from "./spaces.js";
import { planTemplate } from "./templates.js";
import { BESIDE_THE_GAME, SCENE_MARK, toldAs } from "./told.js";

/**
 * What kind of film a brief or a pasted script is, where nobody said. A person may choose a format and a genre; most paste what
 * they have, and it says plainly enough what it is. Told nothing, every step staged a match, a phone ad and a rescue as a quiet
 * story: still views that begin and end at rest.
 *
 * Each kind is read narrowly, and never from a word in passing. An ad, a vlog and a demo are what a text calls itself: a woman who
 * answers an ad is in a story. Sport and a chase are what happens in it, there and then: a boxer at a hospital bed is in one too.
 * Read as nothing, a film is planned as it always was and its writer can still choose; read as the wrong kind, it is spoilt.
 */

/** A script's sentences: its headings, and the names of who speaks, say nothing of what happens. */
const sentencesOf = (text: string) => withoutSpeech(text).split(/\n+/).filter((row) => !/^\s*(?:INT|EXT|INT\.?\/EXT)\b/.test(row)).flatMap((row) => row.split(/(?<=[.!?;])\s+/)).filter((part) => /\p{L}{3}/u.test(part));
const count = (parts: readonly string[], re: RegExp) => parts.filter((part) => re.test(part)).length;

/** A few lines are an idea, which has to say what it is; a longer text has to show it. */
const IDEA_SENTENCES = 6;

/**
 * What a text calls itself: all of an idea, and of anything longer its first two lines, where they stand above the first scene.
 * What comes after them is about what happens: a battle written as "a demonstration of power" is no demo.
 */
function title(text: string): string {
  const said = oneSpaced(withoutSpeech(text));
  if (sentencesOf(text).length <= IDEA_SENTENCES) return said;
  const scene = said.search(SCENE_MARK);
  return (scene < 0 ? said : said.slice(0, scene)).split("\n").filter((row) => row.trim()).slice(0, 2).join("\n").slice(0, 300);
}

// ------------------------------------------------------------------ what a text calls itself

/** Asking for a film before saying which: "Make me", "I want", "This should be". */
const ASKS = String.raw`(?:(?:please|can you|could you|hey|hi|ok|okay|so),? )*(?:(?:i|we)(?:'d| would)? (?:want|need|like)(?: to (?:make|see|do|have|film|shoot))?|let'?s (?:make|do|film|shoot)|make|create|write|film|shoot|generate|plan|produce|do|design|give|help me (?:make|with)|turn (?:this|it) into|looking for|this (?:is|should be)|it(?:'s| is| should be))? ?(?:me |us )?`;
/** What may stand before the name of a thing in one breath: its article, its length, how it feels. A second article, an owner or a preposition starts a sentence about something else: "A woman answers an ad". */
const ONE_BREATH = String.raw`(?:(?:an?|the|our|my|this|one|some|another) )?(?:(?!(?:an?|the|her|his|their|its|who|whose|that|which|and|to|in|on|at|for|of|with|from|by|about|is|are|was|makes?|films?|shoots?|writes?|watch(?:es)?|finds?|sees?|sells?|hates?|loves?)\b)[\w'’%&+.-]+,? ){0,6}?`;
/** Whether a text calls itself one of these: asked for, or named where a sentence, a line or a title starts. */
const calls = (names: string): RegExp => new RegExp(String.raw`(?:^|[.!?\n]\s*|[-–—:|]\s+)["“'(\[]?${ASKS}${ONE_BREATH}(?:${names})(?![\w-])`, "i");

// ------------------------------------------------------------------ sport

/** The sports themselves. */
const SPORT = /\b(?:football|soccer|futsal|basketball|netball|volleyball|handball|rugby|cricket|baseball|softball|hockey|lacrosse|tennis|badminton|squash (?:match|court)|padel|table tennis|golf|boxing|kickboxing|mixed martial arts|mma|wrestling|judo|gymnastics|athletics|(?<!(?:movie|film|reading|gaming|tv) )marathon(?! of)|triathlon|relay|hurdles|long jump|high jump|pole vault|javelin|weightlifting|powerlifting|deadlift|clean and jerk|cross-?fit|parkour|free-?running|skateboard(?:ing)?|skate ?park|kickflip|bmx|snowboard(?:ing)?|ski race|slalom|surfing|velodrome|motocross|grand prix|bouldering|sprint|(?:100|200|400|800|1500)[- ]?(?:m|metres|meters))\b/i;
/** Whoever plays them. Somebody who does may be in any story. */
const PLAYER = /\b(?:footballers?|cricketers?|golfers?|boxers?|kickboxers?|wrestlers?|gymnasts?|sprinters?|hurdlers?|weightlifters?|powerlifters?|skateboarders?|skaters?|snowboarders?|surfers?|swimmers?|rowers?|cyclists?|racing drivers?|athletes?|strikers?|wingers?|goalkeepers?|quarterbacks?|point guards?|runners?|climbers?|free-?runners?|divers?)\b/i;
/** Where it is played and who else is there: enough in a script that shows the play and never says which game it is. */
const GROUND = /\b(?:stadium|training ground|playing field|touchline|sideline|corner flag|goalposts?|goalmouth|penalty (?:area|box|spot)|free[- ]throw line|try line|scrum|defenders?|midfielders?|referee|umpire|scoreboard|starting (?:blocks|line)|finish(?:ing)? line)\b/i;
/** A film that is a match or a race, by its own name for itself. "How my parents met, at a football match" is not. */
const EVENT = calls(String.raw`(?:match|game|bout|final|derby|race|relay|sprint|marathon(?! of)|rally|fast break|penalty|workout|training (?:session|montage))`);
/** A sport being played: a moment only play has, or a film made of it. */
const PLAYED = /\b(?:match point|game point|set point|kick-?off|(?:last|final|first|opening|ninetieth|90th) (?:minute|lap|over|set|quarter|inning|whistle|bell|metres|meters)|round (?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d+)\b|\bround (?:of|in) (?:a|the) (?:bout|match|title)\b|mile \d+|buzzer|fast break|free kick|penalty (?:kick|shoot-?out)|tennis rally|rall(?:y|ies) of|relay (?:race|team)|cup final|starting (?:blocks|line|gun)|finish(?:ing)? line|(?:sports?|training|workout|match|race|gym) (?:film|reel|edit|montage|highlights)|highlights reel|(?:bike|cycling|cycle|road|swimming|rowing|ski|horse|foot|motor|sprint|hurdles|downhill) race)\b/i;
/** What only a body in play does. */
const IN_PLAY = /\b(?:dribbl(?:es|ing)|dunks?(?! (?:(?:her|his|their|a|the) )?(?:biscuit|cookie|doughnut|bread|toast|teabag|head))|(?:diving )?volleys?|scores (?:the|a|in|twice|from|at|with|again)|shoots (?:from|low|wide|at goal)|slam|serves (?:an ace|for the)|tackles?|headers?|kickflips?|clean and jerk|clears the bar|makes the lift|crosses the (?:finish(?:ing)? )?line|breaks the tape|sprints (?:for|to|down|clear|the last)|lands (?:the|a|his|her|it as) ?(?:trick|jump|flip|vault|landing|sun)?|knock-?out|combination|overtakes|drives the lane|beats (?:two|three|the|his|her) (?:defenders?|man|keeper|goalkeeper|marker)|crosses the (?:rooftops|court|pitch)|carves|paddles into|drops in(?:to)?|lap after lap|chalks up|skipping rope|heavy bag|punch ?bag|on the (?:beam|pommel horse|parallel bars|podium)|floor routine|(?:inside|from inside) the barrel|(?:one|a|the) (?:last |perfect |big )?wave,|doing tricks|keepie[- ]uppies|(?:metre|meter|platform|high|cliff) dive[rs]?|no splash|personal best|(?:one|the) last rep|train(?:s|ing) (?:alone|before dawn|at dawn|in the rain|for the (?:fight|race|final)))\b/i;
/** A film about somebody who plays, or did: how it is shot is a story's. */
const A_LIFE = /\b(?:retired?s?|former|once|used to|years? (?:ago|later|after|since)|remembers?|memor(?:y|ies)|ex(?:-\w+)?|widow\w*|funeral|grave|died|dead|dying|hospital|cancer|treatment|divorc\w*|wedding|letters?|photographs?|falls? (?:for|in love)|love story|kiss\w*|quits?|never (?:won|played|raced)|gives? up|clears? out|commentator|coach(?:es)? (?:packs|clears|sits|tells)|explain\w*|why|history of|what happens|how (?:the|a|an|to|do|does|my|we|they|he|she|i)\b|parents|true story|fantasy football|runners?[- ]up|runner beans?|boxer (?:shorts|dog|puppy)|(?:table )?football (?:table|scarf|stickers?|widow))\b/i;
/** What a body does in play, in a script that shows it over several sentences. */
const PLAY = /\b(?:scor(?:es|ing)|dribbl(?:es|ing)|dunks?|shoots (?:low|wide|high|from|at|for)|volleys?|serves? (?:an?|out|wide|for)|tackles?|crosses (?:over|the ball|it in)|sprints|(?:out)?runs (?:the|down|at|past)|races (?:down|past|for|to|along|round)|lifts (?:the bar|it)|makes the lift|misses a|jumps|leaps|vaults|flips|lands (?:it|the|a)|kicks (?:off|the)|passes|drives (?:the lane|into the box|for)|breaks (?:down|away|the (?:tape|line))|rides the tackle|beats (?:two|three|the|his|her|one)|swings (?:the (?:bat|racket)|for)|spins (?:past|off)|rebounds?|steals?|throws (?:the|a) (?:ball|pass|punch|jab)|slips the punch|weaves|jabs?|hooks|combination|paddles|drops in|carves|punches (?:the bag|the pads)|trains|crosses the (?:rooftops|line|finish|court|pitch)|takes (?:it|the ball) on|turns the (?:first |second |last )?defender|(?:strikes|slots|curls|heads|chips|flicks|knocks|drags|keeps|loses) (?:it|the ball|the puck)|the (?:ball|puck) (?:bends|flies|drops|loops|spins|sails|skids|hits)|the net)\b/i;
/** How much of a script has to show play: a story with one match in it does not. The fewer sentences do, the larger a part of it they have to be. */
const showsPlay = (plays: number, all: number) => (plays >= 3 && plays / all >= 0.15) || (plays >= 2 && plays / all >= 0.25);
/** Two people hitting each other are at a sport where there is a bell, a round or somebody to stop them. */
const BOUT = /\b(?:boxing|boxers?|kickbox\w+|mma|mixed martial arts|judo|wrestl\w+)\b[^]*\b(?:rounds?|bell|referee|ref|bout|title|ropes|cornerman|corner|weigh-in|scorecards?|tournament|championship|match)\b|\b(?:rounds?|bell|referee|bout|title|tournament|championship|match)\b[^]*\b(?:boxing|boxers?|kickbox\w+|mma|mixed martial arts|judo|wrestl\w+)\b/i;

/** Whether these words are of sport being played, or of a body put to the test the way sport does. */
export function readsAsSport(text: string): boolean {
  const said = withoutSpeech(text), parts = sentencesOf(text);
  if (parts.length <= IDEA_SENTENCES) return (SPORT.test(said) || PLAYER.test(said)) && (PLAYED.test(said) || IN_PLAY.test(said) || EVENT.test(title(text))) && !A_LIFE.test(said);
  const named = count(parts, SPORT) + count(parts, PLAYER) + count(parts, GROUND);
  return (named > 0 && (PLAYED.test(said) || named > 1) && showsPlay(count(parts, PLAY), parts.length) && !BESIDE_THE_GAME.test(said)) || toldAs(text) === "sport";
}

// ------------------------------------------------------------------ a chase, an escape, a rescue

/** One after another with something to lose, or away from what holds or hunts them: named, or happening. */
const PURSUIT = /\b(?:(?:car|foot|rooftop|motorbike|motorcycle|horse|horseback|boat|police|street|high[- ]speed) chase|chase (?:scene|sequence|film)|(?:is|are|being|gets?) (?:chased|hunted|pursued)|(?:chas|pursu)(?:e|es|ing|ed by) [^.\n]{0,60}\b(?:through|across|over|down|along|into|off|onto)|outruns?|getaway (?:car|driver)|on the run from|flees? (?:from |across |through |over |down |into )?(?:the |a |an |his |her |their )?(?:\w+ ){0,2}(?:police|guards?|soldiers|army|mob|gang|hunters?|killers?|captors?|wolves|fire|flames|flood|storm|lava|dogs?|bombs?|explosion|monster|creature)|(?:escapes?|breaks? (?:out|free)|gets? out) (?:of |from )?(?:a |an |the |his |her |their )?(?:\w+ ){0,2}(?:prison|jail|cell|lab(?:oratory)?|facility|prison camp|labour camp|compound|cage|trap|burning \w+|sinking \w+|flood(?:ed|ing) \w+|flood\w*|fire|flames|guards?|police|kidnappers?|captors?|soldiers|mob|hunters?|submarine|mine|cave|avalanche|wreck(?:age)?|asylum|bunker|palace|castle|dungeon|tower|mansion|cult|warehouse)|runs? from the (?:\w+ )?(?:lava|police|flood|fire|wave|bulls?|wolves|dogs|guards|monster)|jail ?break|prison break|escape (?:scene|sequence))\b/i;
/** What will kill whoever does not move, there and then. */
const DANGER = /\b(?:burning (?:\w+ ){0,2}(?:building|house|block|barn|flat|ship|car|bus|train|forest|wreck|apartment|tower|hotel)|(?:building|house|car|ship|plane|bus|barn|flat|tower|forest) (?:is )?on fire|avalanche|lava|erupting volcano|flash flood|flood ?waters?|landslide|mudslide|wildfire|forest fire|tornado|tsunami|tidal wave|rapids|undertow|rip current|(?:pulled|dragged|sucked) under|sinking (?:ship|car|boat|ferry)|collapsing (?:\w+ )?(?:building|mine|bridge|tunnel|roof|tower|dam|cave)|(?:floor|roof|ice|ledge|bridge|stairs?|staircase|steps|scaffold(?:ing)?|rope|tunnel|cliff|rock|snow) (?:\w+ ){0,2}(?:gives?|giving) way|runaway (?:train|lorry|truck|car|tram)|building (?:is )?(?:coming down|collapsing|falling)|water is (?:coming in|rising)|(?:trapped|stuck) (?:in|under|inside) (?:a |the )?(?:\w+ ){0,2}(?:car|lift|rubble|cave|mine|wreck|well|fire|flood|water|ice))\b/i;
/** "Snowmobile vs avalanche". */
const VERSUS = /\bvs?\.? (?:the |an? )?(?:avalanche|flood|tsunami|tornado|wave|lava|train|wildfire|volcano)\b/i;
/** A body thrown at it. */
const EFFORT = /\b(?:runs?|sprints?|races|jumps?|leaps?|vaults?|dives?|swims?|climbs?|scrambles?|crawls?|slides?|rolls?|skis?|swings?|drops (?:onto|into|from)|carr(?:y|ies)|drags?|hauls?|pulls (?:him|her|them)|kicks (?:off|the|open)|crash(?:es)? (?:through|into|down)|smash(?:es)? (?:through|into)|bursts? (?:through|out|into)|throws? (?:himself|herself|themselves|the)|ducks|dodges|skids?|swerves?|rams?|hits the|lands (?:on|hard)|twists free|lunges?|tears (?:through|down|across)|saves?|rescues?|gets? (?:him|her|them|everyone) out|wad(?:es|ing)|to go|still inside)\b/i;
/** Something small or gentle run after, a figure of speech, or a story from long after. */
const NOT_A_CHASE = /\b(?:chas(?:e|es|ing) (?:(?:after|a|an|the|her|his|their|its|one|some) )*(?:\w+ )?(?:dreams?|sunset|sun|sunlight|light|shadows?|deadlines?|clout|fame|perfection|likes|tail|butterfl(?:y|ies)|balloons?|kites?|hat|bubbles|ball|bus|leaves|leaf|pigeons?|ghosts?|memor(?:y|ies)|sleep)|(?:cat|dog|puppy|kitten|toddler|light|shadow|wind|wave|child|girl|boy|kid|children|grandson|granddaughter)s? (?:is |are )?(?:chas|race)\w*)\b/i;
const LONG_AFTER = /\b(?:used to|documentary|remembers?|memor(?:y|ies)|years? (?:ago|later|after|since)|after the (?:fire|flood|avalanche|storm|crash|war)|aftermath|history of|explain\w*|why|how (?:the|a|an|do|does|to)\b|paint(?:s|ing)|photographs?|dream(?:s|t|ing)?|imagin\w+|toy|model (?:train|ship|boat|plane)|museum|poem|song about|retired|board game|video game)\b/i;
const SCRIPT_EFFORTS = 5, SCRIPT_EFFORT_SHARE = 0.3;

/** Whether these words are of a chase, an escape, a rescue or another race against harm, and not of a fight. */
export function readsAsChase(text: string): boolean {
  const said = withoutSpeech(text), parts = sentencesOf(text);
  if (parts.length <= IDEA_SENTENCES) return !NOT_A_CHASE.test(said) && !LONG_AFTER.test(said) && (PURSUIT.test(said) || VERSUS.test(said) || parts.some((part) => DANGER.test(part) && EFFORT.test(part)));
  const efforts = count(parts, EFFORT);
  return (efforts >= SCRIPT_EFFORTS && efforts / parts.length >= SCRIPT_EFFORT_SHARE) || toldAs(text) === "chase";
}

// ------------------------------------------------------------------ someone filming themselves, a product ad, a demo

/** Somebody's own video of their day. A day in the life of a lighthouse keeper is a story, and so is one about an influencer. */
const VLOG = calls(String.raw`vlog(?:[- ]style)?(?: \w+)?|(?:day|week|morning|evening|night)[- ]in[- ]my[- ]life(?: \w+)?|grwm|get[- ]ready[- ]with[- ]me|what i eat in a day|come with me (?:to|while|as)|(?:come )?spend (?:a|the) day with me|influencer (?:video|reel|clip|post|content)|(?:morning|night|evening|skincare|gym) routine (?:video|reel|clip|vlog)|my (?:morning|night|evening|skincare|gym) routine`);
/** Somebody's own footage, said by how it is made: they hold the camera and talk to whoever follows them. */
const OWN_FOOTAGE = /\bselfie[- ]stick\b|\bfront camera\b|\b(?:tells?|telling|says?|shows?) (?:\w+ )?(?:to )?(?:her|his|their|my) followers\b|\bI film (?:all|it|my|every|the)\b|\b(?:talking|talks) to (?:us|the lens|(?:the |her |his |my )?camera) (?:as|while|like)\b|\bshaky phone (?:footage|video)\b/i;
const CREATOR = calls(String.raw`ugc(?:[- ]style)?(?: \w+)?|user[- ]generated(?: \w+)?|unboxing (?:video|ad|clip|reel|the|my|our|this)|(?:creator|influencer|testimonial|selfie|(?:phone|iphone)(?:[- ](?:shot|filmed))?|customer|tik ?tok|reels?|shorts?|instagram|self[- ](?:shot|filmed))(?:[- ]style)?,? (?:ad|advert|review|testimonial|promo)|testimonial (?:video|clip|ad|for)|(?:honest |product |video |tik ?tok style |quick )(?:review) (?:of|for)|review (?:video|clip) (?:of|for)`);
/** Told to the lens, and something is sold by it: two things a story about somebody with a phone does not have together. */
const TO_THE_LENS = /\b(?:talk\w*|speak\w*|tell\w*|show\w*|hold\w*|say\w*)\b[^.\n]{0,60}\b(?:to|into|up to|at|on) (?:the |her |his |their |my |a )?(?:front )?(?:camera|lens|phone)\b|\bphone at arm'?s'? length\b|\b(?:films?|filming|records?|recording) (?:herself|himself|themselves|myself)\b|\bselfie\b|\bselfie[- ](?:style|mode|video|cam)\b|\b(?:tik ?tok|reels?|ugc)[- ]style\b/i;
const SOLD = /\b(?:ad|advert|(?:is|are) ours|our (?:\w+ ){0,2}\w+ (?:and says|and tells)|my (?:\w+ ){0,3}(?:shop|store|brand|company|label|serum|cream|product|app)|(?:happy|real|paying) customer|try[- ]on haul|promo code|discount code|link (?:is )?in (?:the |my |her |his |their )?(?:bio|description|comments)|our (?:new |own )?(?:\w+ ){0,2}(?:app|serum|cream|balm|bottle|drink|snack|shoe|bag|mat|kit|brand|product|range)|(?:the|her|his|this|my|a) (?:new|favou?rite) (?:\w+ ){1,3}(?:to the camera|to camera|and tells?)|why (?:she|he|they|i) (?:threw out|switched|swear|stopped buying)|(?:product|brand) (?:\w+ ){0,3}(?:to|into) (?:the )?(?:camera|lens))\b/i;

const DEMO = calls(String.raw`product (?:demo|demonstration|tour|walk-?through|tutorial)(?: \w+)?|(?:(?:app|software|feature|step[- ]by[- ]step|quick|short) )?(?:demo|walk-?through|tutorial|how-?to)(?: (?:video|clip|guide|film))? (?:of|for|on|showing|about)|demo (?:video|film|clip|reel)|how to (?:use|set up|fit|install|assemble) (?:the|a|an|our|my|your|[A-Z]\w+)|what'?s in the box`);
/** Asked for by what it shows: our own thing, taken through its parts or its steps. */
const OUR_THING = new RegExp(String.raw`(?:^|[.!?\n,]\s*)${ASKS}(?:show(?:s|ing)?|walk(?: me| us| people)? through|demonstrat(?:e|es|ing)|go through) [^.\n]{0,50}\b(?:our|my)\b`, "i");
const BY_STEPS = /\b(?:features?|step[- ]by[- ]step|steps?|one at a time|tap|taps|button|dial|pocket|sleeve|set ?up|unbox\w*|assembl\w+|taken apart|put (?:it )?(?:back )?together|goes together|pack it away|how (?:our|my) [^.\n]{1,40} works?)\b/i;
/** "Show how it works" may be asked of a heart or a river: of a product, the words also say what is done with it. Asked for, never something somebody in it does. */
const WORKS = new RegExp(String.raw`(?:^|[.!?\n]\s*)${ASKS}(?:a (?:short |quick )?(?:video|clip|film) )?(?:show(?:s|ing)?|demonstrat(?:e|es|ing)|to show) (?:people |viewers |customers |us )?how (?:the|an?|our|my|your) [^.\n]{1,60}(?:works?|folds?|opens?|fits?|clips?|locks?)\b`, "i");
const USED = /\b(?:app|product|gadget|device|tool|kit|our|clips? it|twists?|unfolds?|folds?|snaps?|press(?:es)?|plugs?|taps?|slides?|screws?|locks?)\b/i;

/** What an ad is called, and not what else is commercial. */
const AD = calls(String.raw`(?:ad|advert|advertisement)(?! (?:man|men|woman|agency|executive|exec|campaign))|commercial(?! (?:pilot|airline|kitchen|district|property|building|space|break|director|agency|lawyer|flight|street|law|success|fish\w*))|promo(?: (?:video|film|clip|reel))?|(?:product|launch|brand|campaign) (?:film|video|teaser|spot|reel)|(?:tv|ad|\d+[- ]?(?:s|sec|second)s?|(?:six|ten|fifteen|twenty|thirty|sixty)[- ]second) spot|sizzle reel|hero (?:film|video)|product shots?`);
/** An ad by how it ends or what it is for, where nobody calls it one: on a logo, on a line, in the company's colours. */
const FOR_A_BRAND = /\b(?:ends?|finish(?:es)?|closes?|final shot|last shot) (?:on|is|with) [^.\n]{0,40}\b(?:logo|tagline|slogan)\b|\b(?:our|the) (?:logo|tagline|slogan|brand colou?rs)\b|\bin our colou?rs\b|\bmake (?:people|them|everyone) (?:want|crave|hungry|thirsty)\b/i;
/** A sentence in which an ad does something is about that ad: "An ad for a kettle leads her to a house". */
const AD_IN_A_STORY = /\b(?:ad|advert|advertisement|commercial|promo)\b(?: (?:for|in|on|about) [^.,;:\n]{1,50}?)? (?:leads?|brings?|appears?|changes|catches|arrives?|promises|asks|falls|haunts|plays|comes|goes|gets|makes|starts|turns)\b/i;
/** Ads a film only mocks or remembers. */
const NOT_AN_AD = /\b(?:parody|spoof|mock(?:ing|s)?|like an? (?:ad|advert|commercial|infomercial)|movie[- ]trailer|advertising (?:man|woman|executive|agency)|copywriter)\b/i;

/** The format these words are plainly written for, where nobody chose one: a creator's ad, a vlog or a product demo. Null for the rest. */
export function readFormat(text: string): "ugc-ad" | "influencer" | "product-demo" | null {
  const called = title(text);
  if (NOT_AN_AD.test(called)) return null;
  if (CREATOR.test(called) || (TO_THE_LENS.test(called) && SOLD.test(called))) return "ugc-ad";
  if (VLOG.test(called)) return "influencer";
  const told = toldAs(text);
  if ((inAdSections(text) && !AD.test(called)) || told === "ugc-ad") return "ugc-ad";
  if (OWN_FOOTAGE.test(called)) return "influencer";
  const steps = BY_STEPS.test(called) && (OUR_THING.test(called) || /\bhow (?:our|my) [^.\n]{1,40} works?\b/i.test(called));
  return DEMO.test(called) || (WORKS.test(called) && USED.test(called)) || steps || told === "product-demo" ? "product-demo" : null;
}

/** Whether these words are plainly a product ad: called one. */
export function readsAsAd(text: string): boolean {
  const called = title(text);
  return !NOT_AN_AD.test(called) && ((AD.test(called) && !AD_IN_A_STORY.test(called)) || FOR_A_BRAND.test(called) || toldAs(text) === "commercial");
}

// ------------------------------------------------------------------ somebody who talks to us

const CAMERA = String.raw`(?:the |my |our )?(?:camera|lens|viewers?|followers|subscribers)`;
/** Said or shown to whoever is watching: "talks straight to the viewer", "looks into the camera and confesses". */
const TO_CAMERA = new RegExp(String.raw`\b(?:talk|speak|explain|tell|say|address|look|star|gaz|smil|confess|read|present|answer|introduc|report|teach|chat|joke|sing)\w*\b[^.!?\n]{0,80}\b(?:to|into|at)\s+${CAMERA}\b|\b(?:talk|speak|explain|tell|joke)\w*\b[^.!?\n]{0,60}\bto (?:us|the audience)\b|\bto camera\b|\b(?:breaks?|breaking) the fourth wall\b|\bgives? (?:her|his|their|my) testimony\b|\b(?:just me|my face|spoken by me)\b`, "i");
/** A film that is somebody's face and what they say, by its own name for itself. "At a job interview" is where a story happens. */
const ABOUT = String.raw`(?=\s*(?:[:,.;–—-]|$)|\s+(?:about|with|of|where|between|in which|on|from|for)\b)`;
const OF_A_FACE = calls(String.raw`talking heads?|podcast(?: (?:clip|episode|style|show))?${ABOUT}|interviews?${ABOUT}|news (?:bulletin|report)|stand-?up(?: comedy)?(?: (?:set|routine|special|clip))?${ABOUT}|video (?:message|letter|diary)|birthday (?:video|message)|message from|portraits? (?:film|video|of)|testimonials?${ABOUT}|monologues?${ABOUT}|confession(?:al)?(?: (?:booth|video|tape))*${ABOUT}`);
/** A script whose lines are marked as said to us, most of them: a mockumentary, a vlog written out. */
const MARKED = /\(\s*(?:(?:[\p{L}-]+,?\s+){0,4})?(?:to|at|into)\s+(?:the\s+|us\b|camera\b|lens\b)?(?:camera|lens|viewers?|audience|us)?\s*[^()\n]{0,40}\)\s*:/giu;
function saidToUs(words: string): boolean {
  const marked = [...words.matchAll(MARKED)].filter((row) => /\b(?:camera|lens|viewers?|audience|us)\b/i.test(row[0])).length, lines = (words.match(/^[ \t]*\p{Lu}[\p{Lu}\d.'’ -]{1,30}(?:[ \t]*\([^)\n]*\))?[ \t]*:/gmu) ?? []).length;
  return marked >= 2 && marked * 2 >= lines;
}
/** Whether a film is somebody who talks to whoever is watching, or a portrait of them: it is of their face, which stays in view. */
export function talksToUs(words: string): boolean {
  const told = oneSpaced(words), said = title(told);
  return TO_CAMERA.test(said) || OF_A_FACE.test(said) || saidToUs(told);
}

// ------------------------------------------------------------------ the kind of a film

export type FilmKind = { /** The format it is planned as: the person's, else the one its words are written for. */ format: string | null; /** The kind of story or footage it is, by a genre's id. */ genre: string | null; /** Somebody in it talks to whoever is watching (`talksToUs`). */ toUs?: true };
/** A film as any step has it: what the person chose, and the words it was planned from. */
export type KindWords = { format?: string | null; genre?: string | null; logline?: string | null; script?: { text?: string | null } | null } | null | undefined;

/**
 * The kind of film every step plans, sends and checks by. What the person chose always stands. A format that is its own kind of
 * film (an ad, a vlog, a demo) is not made into sport or a chase by what happens in it, and a story may be.
 */
export function filmKind(film: KindWords): FilmKind {
  const words = film?.script?.text?.trim() || film?.logline?.trim() || "", kind = kindOf(film, words);
  // A fight, a chase or a match is what happens in it, whoever tells it.
  return words && !["action", "chase", "sport"].includes(kind.genre ?? "") && talksToUs(words) ? { ...kind, toUs: true } : kind;
}

function kindOf(film: KindWords, words: string): FilmKind {
  const chosen = genreOf(film?.genre)?.id ?? null, picked = film?.format?.trim() || null;
  // Action is a fight or a chase, and each is shot its own way where the format leaves that open.
  const open = !picked || planTemplate(picked)?.anyKind === true;
  const genre = chosen === "action" && open && words && !readsAsFight(words) && readsAsChase(words) ? "chase" : chosen;
  if (!words) return { format: picked, genre };
  // A fight is a fight, whatever else its words sound like, unless it is one with rounds and a bell.
  const fight = !chosen && readsAsFight(words) && !(readsAsSport(words) && BOUT.test(words));
  const format = picked ?? (fight ? null : readFormat(words)), template = planTemplate(format);
  if (chosen || fight) return { format, genre: fight && (!template?.craft || template.mayFight) ? "action" : genre };
  // A kind that says for itself how it is shot (an ad, a vlog, an explainer, a film cut to a track) is not made into another.
  if (format && !template?.anyKind) return { format, genre: null };
  if (!format && readsAsAd(words)) return { format, genre: "commercial" };
  // Whoever runs for their life is in no match.
  const chase = readsAsChase(words);
  if (readsAsSport(words) && !(chase && DANGER.test(words))) return { format, genre: "sport" };
  return { format, genre: chase ? "chase" : null };
}
