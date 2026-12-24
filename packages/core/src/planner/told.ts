import { withoutSpeech } from "../harness/dialogue.js";

/**
 * What kind of film an idea is when it is told at length: a paragraph or two of prose, and no script. Whoever tells a whole film
 * seldom names its kind, and what gives it away is spread over the telling: who is racing in one sentence, the crowd in the next.
 * So each kind is known by several sorts of word that a film of it has together and a story hardly ever does, and by how many
 * sentences show it. Words that call themselves something else, a documentary or a comedy, are that.
 */

/** A film of another sort, by its own name for itself. */
const ANOTHER = /\b(?:documentar(?:y|ies)|docu-?(?:series|drama)|mockumentary|comed(?:y|ies)|sitcom|sketch|drama|horror|ghost story|love story|romance|explainer|music video|musical|parody|spoof|satire|poem|diary|portrait of (?:a|an|the|my|her|his|one)|(?:my|our|the) (?:band|song|single|lyrics|chorus)|(?:small|short|true|little|sad) story|(?:really|actually) happened|(?:which|that|to) explains?)\b/i;
/** Told from long after, or about whoever is not there. */
const LOOKING_BACK = /\b(?:\d+|ten|twenty|thirty|forty|fifty|sixty|many|some|few) years (?:ago|later|since|on)\b|\byears (?:ago|later)\b|\b(?:used to|retired|remembers?|funeral|ashes|grandchildren|(?:has|had|have|he's|she's|they've) never (?:won|played|raced|watched|seen))\b/i;

type Told = {
  /** What a film of this kind always has, each found somewhere in the telling. */
  has: readonly RegExp[];
  /** What it has most of, and how many of these it takes. */
  most?: { of: readonly RegExp[]; least: number };
  /** What happens in it, and in how many sentences at least it is seen. */
  shows?: { what: RegExp; sentences: number };
  never?: RegExp;
};

/** Any of these words or phrases, whole. */
const any = (...words: string[]): RegExp => new RegExp(String.raw`(?<![\p{L}\d])(?:${words.join("|")})(?![\p{L}\d])`, "iu");
const EACH_OTHER = "(?:each other|eachother|one another)", THEM = "(?:him|her|it|them|me|us)", THEIRS = "(?:his|her|its|their|my|the)";
const STRIKER = "(?:fists?|elbows?|forearms?|knee|shoulder|palm|boots?|heel|skull|blades?|staff|pole|tail|claws?|jaws?|shield|axe|hammer|spear|chain)";

const KINDS = {
  "ugc-ad": {
    has: [
      // Somebody's phone is what films it. A phone call is a phone call.
      any("selfie", "front(?:-facing)? camera", "webcam", "ugc", "creator[- ]style", "tik ?tok", "vlog[- ]style", "(?:films?|filming|records?|recording|videos?|videoing) (?:him|her|them|my)sel(?:f|ves)", String.raw`(?:talk|speak|whisper|chat|mumbl)\w* (?:in)?to (?:${THEIRS}|a) phone`, String.raw`hold(?:s|ing) (?:${THEIRS}|a|up ${THEIRS}) phone(?! to (?:her|his|my|one) ear)`, String.raw`(?:props?|propped|leans?|leaning) (?:${THEIRS}|a) phone`, "phone (?:is )?(?:propped|leaning|leans|at arm'?s length|in selfie)", "phone (?:video|footage|camera)", "(?:shot|filmed) (?:on|with) (?:a|an|her|his|my) (?:i?phone|phone)"),
      any("says?", "saying", "tells?", "telling", "talk(?:s|ing)?", "speak(?:s|ing)?", "whisper(?:s|ing)?", "going on about", "mentions?", "explain(?:s|ing)?", "swears?", "admits?"),
      // There is a thing in it, by its name or in the hand.
      any(String.raw`(?<!(?:man|woman|boy|girl|lad|lass|guy|dog|cat|horse|child|kid|baby|friend|uncle|aunt|doctor|nurse|teacher|town|village|street|place|film|song|she|he|who|i|they|we|was|were|and|mother|father|sister|brother|son|daughter) )called`, "the name is", "(?:i|we) sell", "our", "my (?:product|brand|shop|stall|business)", "this (?:thing|stuff|little)", String.raw`holds? (?:it|one) up`, String.raw`(?:shows?|squeezes?|tries|uses?|swears by) (?:the|this|a|our|my) (?:[\w-]+ ){0,3}(?:tin|jar|tube|bottle|box|pack(?:et)?|pouch|mask|can|cream|balm|brush|paste|serum|spray|sachet|powder|oil|soap|bag|flask|charger|app|kit)`),
      any("link", "discount", "promo(?:tion)?(?: code)?", "half price", "percent off", "quid", "pounds", "dollars", "bucks", "euros", "naira", "cedis", "rand", "shillings", "rupees", "ninety[- ]nine", String.raw`\d+[.,]\d\d`, "best money", "cheap(?:er)?", "refund", "money back", "(?:day|night)s? return", "buy(?:ing)?", "bought", "sold out", "orders? (?:one|it|yours|now|here|from)", "whats ?app", "testimonial", "review", "paid social", "recommends?", "swears? by", "sen[dt] it back", "get (?:one|yours)"),
    ],
  },
  "product-demo": {
    has: [
      // Whose thing it is.
      any("ours", "our(?! (?:house|home|kitchen|family|mother|father|mum|mom|dad|parents|street|road|town|village|city|school|lives|heads|hands|eyes|own way))", "(?:i|we) (?:sell|make|made|built|build|designed|invented)", "(?:brother|sister|husband|wife|dad|mum|mom|friend|son|daughter) (?:made|built|invented|designed)", "an? (?:new )?(?:app|tool|gadget|device|machine|kit|tent|system|service|website) (?:that|which|called|for)", "(?:this|the) (?:app|tool|gadget|device|product|machine|kit)"),
      any("shows? (?:it (?:working|in use|going)|(?:people |customers |them |us |you )?how|exactly how|them|what it does)", "show(?:ing|s)? how", "how (?:do you|to|it works|our|you|easy|simple|quick(?:ly)?|the)", "see it (?:work|working|in use)", "walk-?through", "walks? (?:us|you|people|them) through", "tutorial", String.raw`demo(?:nstrat\w+)?`, "step[- ]by[- ]step", "(?:each|every) step", "steps?", "instructions?", "unboxing", "set(?:ting)? (?:it )?up", "assembl(?:y|e|es|ing)", "features?"),
      any("labels?", "labell?ed", "captions?", "on[- ]?screen", "on the screen", "text", "narrator", "voice-?over", "first(?:ly)?", "second(?:ly)?", "then", "next", "after that", "finally", "finish(?:es)? with", "close-? ?ups?", "go in close", "from above", "top[- ]down", "overhead", "plain background"),
    ],
    shows: { what: any("press(?:es|ed)?", "taps?", "clicks?", "clips?", "flips?", "slides?", "push(?:es)?", "pulls?", "twists?", "squeez(?:es?|ing)", "turns?", "opens?", "closes?", "folds?", "unfolds?", "drags?", "picks?", "undo(?:es)?", "tightens?", "loosens?", "lifts?", "lowers?", "locks?", "unlocks?", "snaps?", "attach(?:es)?", "removes?", "plugs?", "scans?", "signs?", "fills?", "pours?", "screws?", "unscrews?", "fits?", "checks?", "types?", "swipes?", "charges?", "wipes?", "rinses?", "hooks?", "straps?", "zips?", "unzips?", "peels?", "sticks?", "mounts?", "sets?", "adds?", "drops? (?:it|the|in)", "puts?", "places?", "holds?", "lights? up", "switch(?:es)? (?:it )?(?:on|off)"), sentences: 3 },
  },
  commercial: {
    has: [],
    most: { least: 2, of: [
      // It is called one.
      any("advert(?:s|ising|isement)?", "ads?", "commercials?", "(?:tv|sec(?:ond)?) spot", "(?:brand|product|launch|promo|promotional|hero) (?:film|video|piece)", "campaign", "promo", "teaser", "for (?:tv|television|cinema|social)"),
      // Whoever sells the thing is speaking.
      any(String.raw`introduc(?:e|es|ing) (?:the |our )?\w+`, "our (?:new|latest|own|next)", String.raw`our (?:[\w-]+ ){0,2}(?:company|brand|product|range|collection|shop|store|customers?|drink|coffee|tea|beer|wine|gin|car|bike|shoes?|trainers|boots|watch|perfume|chocolate|biscuits?|bread|sauce|hotel|airline|bank|app|phones?|jacket|mattress|bed|sofa|soap|candles?)`, "(?:the|for) launch(?: of)?", "(?:i am|i'm|im) the owner", "(?:i|we) sell", String.raw`(?:our|my) (?:[\w-]+ )?(?:company|business|brand|bakery|studio|workshop)`, "we(?:'re| are) launching", "we(?:'d|d)? (?:want|like|love|need) (?:people|viewers|a|an|something)", String.raw`for the \w+ market`, "(?:it'?s|is) for (?:teens|people who|anyone who|everyone who)", "the (?:brand|client)"),
      // It ends on the name of it.
      any("tagline", "strap ?line", "slogan", "end (?:frame|card|line|title)", "pack ?shot", "logo", "(?:just|only) the name", "(?:the|our) name (?:appears|comes up|fades in|at the end|on screen)", String.raw`(?:a )?(?:\w+ )?voice(?:-?over)?(?: on [^.,]{1,30})? says,`, "voice-?over(?: on [^.,]{1,30})?,", "the line,", "(?:ends?|close|closes|finish(?:es)?) (?:on|with) the (?:name|line|bottle|product|pack|logo|can|car)"),
    ] },
  },
  action: {
    has: [any(EACH_OTHER, "both", "two", "three", "against", "versus", "vs", "the other", "rivals?", "enem(?:y|ies)", "guards?", "attackers?", "opponents?", "assassins?", "monsters?", "beast", "giant", "robots?", "warriors?", "knights?", "samurai", "ninjas?", "soldiers?", "masters?", THEM)],
    shows: { what: any(
      "fights?", "fighting", "battles?", "duels?", "duell?ing", "brawls?", "clash(?:es)?", "(?<!(?:heart|panic|asthma) )attacks?", "attacking", "punch(?:es|ing)?", "kicks?", "slash(?:es)?", "stabs?", "smash(?:es)? (?:into|through)", "smash, smash", "head-?but+s?", "parr(?:y|ies)", "deflects?", "dodges?", "ducks (?:under|away)", "lunges?", "jabs?", "uppercuts?", "tackles?", "impales?", "hacks? at", "wrestles?", "grapples?", "spars?", "disarms?", "staggers?",
      String.raw`(?<!doors? )slams?(?! (?:the|her|his|a|their|it) ?(?:\w+ )?(?:doors?|drawer|phone|book|laptop|lid|glass|cup|shut))`, `strikes? (?:${THEM}|${THEIRS}|at|back|again|first)`, `blocks? (?:${THEM}|${THEIRS}|every|another)`, `counters (?:with|${THEIRS}|every)`, `(?:shoves?|rams?|chokes?|bites?|pins?|throws|hurls|flings|knocks|kicks|drives|sends|slams|beats|hits?|batters?) ${THEM}`,
      `swings? (?:${THEIRS}|a|at)`, `(?:go(?:es)?|went) (?:for|at) (?:${EACH_OTHER}|${THEM}|${THEIRS} (?:throat|neck|face))`, `(?:hurt(?:s|ing)?|hits?|hitting) ${EACH_OTHER}`, "gets? hit", "(?:a|an|the|heavy|hard|first|last|next|final|each|every|trad(?:e|es|ing)|exchang(?:e|es|ing)) blows?", "(?:thrown|hurled|knocked|flung|blasted) (?:back|down|over|off|through|thru|into|across|clear)", "sent flying", "driven back", "pinned (?:down|against|under|beneath)", `sweeps? ${THEIRS} (?:legs|feet)`, `(?:traps?|breaks?|snaps?|grabs?|twists?|catches) ${THEIRS} (?:wrists?|arms?|legs?|neck|sword|blade|staff|fists?|guard|throat)`,
      `${STRIKER} (?:to|into|through|across|against|meets?|lands?|connects?|crash(?:es)?) (?:${THEIRS}|a|an) `, "(?:steel|swords?|blades?|metal) (?:rings?|meets?|sparks?|clash|clang)",
    ), sentences: 3 },
    never: any("nobody (?:lays|touches|throws)", "without (?:a|any) (?:punch|blow|fight)", `(?:they )?(?:don'?t|dont|never) (?:touch|hit|fight)(?: ${EACH_OTHER})?`),
  },
  sport: {
    has: [any("football", "soccer", "futsal", "basketball", "netball", "volleyball", "handball", "rugby", "cricket", "baseball", "softball", "hockey", "lacrosse", "tennis", "badminton", "squash", "padel", "table tennis", "ping ?pong", "golf", "boxing", "wrestling", "sumo", "judo", "karate", "taekwondo", "fencing", "archery", "darts", "snooker", "bowling", "curling", "polo", "kabaddi", "dodgeball", "gymnastics", String.raw`trampolin\w+`, "athletics", "cycling", "bmx", "rowing", String.raw`canoe\w*`, String.raw`kayak\w*`, "regatta", "surfing", String.raw`skateboard\w*`, "figure skating", "skiing", String.raw`snowboard\w*`, "slalom", "bobsleigh", "luge", "climbing (?:wall|route|competition)", "bouldering", "weightlifting", "powerlifting", "deadlift", "strongman", "tug[- ]of[- ]war", "arm wrestling", "marathon", "triathlon", "relay", "sprint", "hurdles", "high jump", "long jump", "pole vault", "javelin", "shot ?put", "discus", "race", "rally", "grand prix", "karting", "show ?jumping", "rodeo", "double dutch", "parkour",
      "(?<!(?:strikes?|lights?|struck|lit|takes?) an? )match(?! (?:to|flares|goes|burns))", "(?:the|this|last|first|big|whole|home|away|deciding) game", "bout", "tournament", "championships?", "(?:cup|grand|regional|national|school|county|league|world|play-?off) final", "the final(?= (?:is|begins|starts|against|in|on|with)|[.,])", "(?:world|league) cup", "derby", "(?:mountain|final|opening) stage", "semi-?final", "olympics?", "team", "gym")],
    most: { least: 2, of: [
      any("riders?", "cyclists?", "runners?", "players?", "teams?", "team ?mates?", "captain", "striker", "winger", "(?:goal)?keeper", "goalie", "defenders?", "bowler", "batsman", "batter", "pitcher", "boxers?", "wrestlers?", "swimmers?", "divers?", "sprinters?", "climbers?", "lifters?", "skaters?", "skateboarders?", "skiers?", "surfers?", "rowers?", "cox", "gymnasts?", "jockeys?", "racing drivers?", "archers?", "fencers?", "opponents?", "rivals?", "favou?rites", "front runners?", "chasers?", "champion", "underdogs?", "substitute", "rookie", "athletes?", "competitors?", "contestants?", "guard"),
      any("scores?", "scored", "score(?:board|line)", "goals?", "(?:match|set|winning|two|three|ten) points?", "laps?", "(?:finish(?:ing)?|try|goal|start(?:ing)?) (?:line|tape)", "(?:crosses|over|at|for|to) the (?:line|tape)", "the (?:whistle|buzzer|gong|starting gun|siren)", "wins?", "won", "winner", "winning", "loses? by", String.raw`[\w-]+ (?:metres|meters|yards|kilometres|kilometers|miles|minutes|seconds) (?:to go|left)`, "podium", "medal", "(?:world|course|club|school|track|lap) record", "personal best", "penalty", "half-?time", "extra time", "(?:last|final|first|second|third) (?:period|half|lap|round|set|quarter|over|climb|bend|straight|attempt|lift|throw|jump|leg|stroke|ball|kick)", "nil", "all square", "(?:one|two|three|four|five)-(?:nil|one|two|three|four|five|all)"),
      any("crowd", "fans", "supporters", "spectators", "cheers?", "cheering", "the stands", "terraces", "stadium", "arena", "ringside", "(?:in|into|out of|round|around) the ring", "rink", "(?:on|the|centre) court", "pitch", "(?:the|running|race) ?track", "playing field", "outfield", "half-?pipe", "ramp", "gym", "slopes?", "(?<!of )course", String.raw`commentat\w+`, "referee", "umpire", "judges", "coach", `${THEIRS} trainer`, "dugout", "off the bench", "sidelines?", "touchline", "changing room", "locker room"),
    ] },
    shows: { what: any("runs?", "running", "sprints?", "sprinting", "rac(?:es|ing)", "rides?", "attacks", "breakaway", "breaks (?:away|free|clear)", "pass(?:es)?", "dribbles?", "shoots?", "(?:slap |last )shot", "scores?", "serves?", "returns?", "volleys?", "smash(?:es)?", "hits?", "tackles?", "jumps?", "leaps?", "dives?", "lifts?", "throws?", "kicks?", "swings?", "vaults?", "lands?", "overtakes?", `catch(?:es)? (?:${THEM}|up)`, "launch(?:es)?", "climbs?", "pedals?", "paddles?", "strokes", "rows", "pulls?", "tips it in", "beats?", "saves?", "blocks?", "steals?", "spins?", "flips?", "crosses", "reaches", "goes (?:off|between|past|round|over|wide|up|down|in|for)", "go off", "come off", "comes? in", "falls?", "slips?", "stumbles?", "side by side", "trains?", "training", "push-?ups", "skips?", "warms? up", "sweats?", String.raw`breath\w*`, "chalks?", "bounces?"), sentences: 4 },
  },
  chase: {
    // Something is after them, or somebody has to be got out of where they are.
    has: [any(String.raw`chas(?:es|ed|ing)`, "(?:a|the|car|foot|high[- ]speed) chase", String.raw`pursu(?:es|ed|ing|ers?|it)`, "hunt(?:s|ed|ing) (?:him|her|them|us)", "being hunted", "(?:are|is|comes?|coming|sent|still|already) after (?:him|them|us|me|her)", `(?:at|on) ${THEIRS} (?:heels|tail|trail)`, "closing in", "gaining on", "wolves", "patrols?", "guards", "police", "soldiers", "drones?", "searchlights?", "sirens?", "outrun(?:s|ning)?", "getaway", String.raw`escap(?:es|ed|ing)`, "breaks? out", "on the run", "flee(?:s|ing)?", String.raw`rescu\w+`, "lifeboat", "firefighters?", "coastguard", "trapped", "stranded", "stuck (?:in|on|under|inside)",
      "avalanche", "landslide", "mudslide", "earthquake", "volcano", "lava", "tornado", "hurricane", String.raw`flood(?:s|ed|ing|water)?`, "the dam", "tidal wave", "collaps(?:es|ing)", "cav(?:es|ing) in", "sinking", "runaway", "(?:beam|roof|bridge|floor|ceiling|tunnel|ice|rope) (?:goes|went|gives|gave|is cracking|cracks|snaps|breaks)", "(?:is|are|building|ship|train|house) (?:is )?on fire", "burning (?:building|house|ship|train|block|barn|forest|car|bus|plane)")],
    most: { least: 2, of: [
      // What is waiting for whoever does not make it.
      any("storm", "sandstorm", "waves", "rocks", String.raw`flood\w*`, "dam", "avalanche", "landslide", "lava", "rapids", "waterfall", "current", String.raw`collaps\w+`, "cav(?:es|ing) in", "(?:on|catches|through the|from the|forest) ?fire", "flames", "burning", "smoke", "cracking", "gives way", "gave way", "thin ice", "ice (?:that |which )?(?:might|may|will|won'?t|cracks?|breaks?)", "sink(?:s|ing)", String.raw`drown\w*`, String.raw`explo\w+`, "bomb", "poison", "cliff(?: edge| face)?", "ledge", "rooftops?", "hang(?:s|ing) (?:there|from|on|by|off)", "(?:will|would|could|before (?:they|he|she|it)) (?:die|spoil|drown|freeze)", "(?:will|to) (?:kill|stop a hanging)", "oxygen", "brakes", "bullets?", "shoot(?:s|ing) at", "wolves", "the water"),
      any(String.raw`(?:[\w-]+ )?(?:minutes?|seconds?|hours?) (?:before|left|to|until|away)`, "before (?:dawn|noon|midnight|sunrise|sunset|dark|nightfall|it (?:goes|blows|closes|sinks|falls|rolls|is too late)|they (?:spoil|close|reach|find|catch|get))", "(?:at|by) (?:noon|midnight|dawn|sunrise)", "running out", "too late", "one (?:road|way) out", "countdown", "just in time", "half a second", "timer", "no time", "(?:minutes?|seconds?) (?:after|later)"),
      any("just as", "just enough", "misse[sd]", "slips?", "slid", "skids?", "half a second", "barely", "inches", "gives? way", "gave way", "narrowly", "hangs?", "hung", "is caught", "grips?", "cling(?:s|ing)?", "the last (?:jump|second|step|gap)", "in time", "won'?t (?:hold|open|start)"),
    ] },
    shows: { what: any("runs?", "running", "ran", String.raw`sprint\w*`, "rac(?:es|ing)", "jump(?:s|ed|ing)?", "leaps?", "leapt", "vaults?", "dives?", "swims?", "swam", "climb(?:s|ed|ing)?", String.raw`scrambl\w+`, String.raw`crawl\w*`, "slides?", "slid", "rolls?", "drops?", String.raw`haul\w*`, "pull(?:s|ed)?", "push(?:es|ed)?", "drag(?:s|ged)?", "crash(?:es|ed|ing)?", "bursts?", "thr(?:ow|ows|ew)", "thrown", "ducks?", "dodges?", String.raw`skid\w*`, String.raw`swerv\w+`, "swings?", "swung", "hits?", "rides?", "drives? (?:straight|through|into|across|down|off|over|the)", "speeds?", "(?:goes|go|went) (?:up|over|across|down|through|under|straight|in)", "gets? (?:up|out|through|across|over|to|off)", String.raw`bounc\w+`, "tears?", "lunges?", "changes direction", "plunges?", "grabs?", "carr(?:y|ies)", "lowers?", "falls?", "reach(?:es)?", "smash(?:es)?", "kicks?"), sentences: 4 },
  },
} satisfies Record<string, Told>;
export type ToldKind = keyof typeof KINDS;

/** Up to six sentences are a few lines, which say what they are; a text of more than twenty is read by how much of it shows a kind (`kind.ts`), since in so many words every sort is found by accident. */
const SHORTEST = 7, LONGEST = 20;
/** The least part of its sentences that show what happens in a film of a kind. */
const SHOWN_SHARE = 0.2;
/** Where a script marks a scene, a shot or a step. "Shot in soft morning light" is about the look, and marks none. */
export const SCENE_MARK = /^[ \t]*[\[(]?(?:(?:INT|EXT|INT\.?\/EXT)\b[ \t.]|(?:SCENE|Scene|SHOT|Shot|STEP|Step)[ \t]*(?:[\d:.#–—-]|(?:one|two|three|four|five|six|first|One|Two|Three|Four|Five|Six|ONE|TWO|THREE|FOUR|FIVE|SIX|[A-Z])\b))/m;

/** The kind of film an idea told at length is, or null: for a script, for a few lines, and for anything that is not plainly one of them. */
export function toldAs(text: string): ToldKind | null {
  const said = withoutSpeech(text), sentences = said.split(/\n+/).flatMap((row) => row.split(/(?<=[.!?;])\s+/)).filter((part) => /\p{L}{3}/u.test(part));
  if (sentences.length < SHORTEST || sentences.length > LONGEST || SCENE_MARK.test(text) || ANOTHER.test(said) || LOOKING_BACK.test(said)) return null;
  const isOne = (told: Told, words: string): boolean => {
    const shown = told.shows ? sentences.filter((part) => told.shows!.what.test(part)).length : 0;
    return !told.never?.test(said) && told.has.every((sort) => sort.test(words)) && (!told.most || told.most.of.filter((sort) => sort.test(words)).length >= told.most.least)
      && (!told.shows || (shown >= told.shows.sentences && shown / sentences.length >= SHOWN_SHARE));
  };
  // The narrowest first: a creator's ad is an ad too. What it costs and where it is sold is what a creator says, so their words count.
  return (Object.keys(KINDS) as ToldKind[]).find((kind) => isOne(KINDS[kind], kind === "ugc-ad" ? text : said)) ?? null;
}
