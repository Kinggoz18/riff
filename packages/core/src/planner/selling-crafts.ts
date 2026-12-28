import { LIVES_OF_THEIR_OWN } from "./as-if-there.js";
import type { GenreCraft } from "./genres.js";

/**
 * The kinds of film that show somebody something: a creator's ad, a vlog, a product ad and a product demo. Each says how it is
 * built, cut, spoken and checked (`GenreCraft`). None of them holds a view until a line is over: a creator talks while their hands
 * work, a product ad has the camera or the light travelling in every view, and a demo shows each step from its start to its result.
 */

/** Words a second people say in a video they made of themselves: quicker than a narrator, and with hardly a gap. */
const TALK_PACE = 3.5;
const TALK_COUNT = "They talk at about seven words in two seconds, or six characters a second in a language written without spaces.";
/** Words a second a voice explains at, so what it says can be followed on the picture. */
const EXPLAIN_PACE = 3;
/**
 * How far a self-filmed clip moves. Measured on finished ones: in a cut that read as lifeless the takes moved 0.8 to 2.1, half of
 * them under 1.5, and in two that did not, none moved less than 1.9.
 */
const SELF_FILMED_TRAVEL = { run: 2, alone: 1.5 } as const;
/** No clip measured moves less than 1 unless next to nothing in it does. */
const SHOWN_TRAVEL = { run: 1.5, alone: 1 } as const;
/** A take of these is failed for its movement only where the check says that nothing happens in it. */
const HARDLY_MOVES = 50;

const HAND_HELD = "The frame is in somebody's hand. It sways with every step, tips when the hands get busy, swings down to the thing and back up to the face, pushes in to show a detail. For an angle or two it may stand propped on a shelf or a dashboard while both hands work, and then they lean in and out of it. It never glides, and it is never locked off.";
const JUMP_CUTS = "Cut it the way people cut their own videos, with jump cuts: the same person in the same place a moment later, a little nearer, further off or to one side, in the middle of a sentence. Two alike in a row are right here, as long as something has moved on (the lid is off, the hair is up, they are at the sink).";

/** An ad somebody films of themselves: the talk and the doing happen at once. */
export const UGC_CRAFT: GenreCraft = {
  id: "ugc-ad", sharesTime: true, angleSec: 2, angleLeastSec: 1, linePace: TALK_PACE, runSec: 15, runsOn: true, leastTravel: SELF_FILMED_TRAVEL, motionFloor: HARDLY_MOVES, jumpCuts: true, fullSpeed: true, fast: null,
  delivery: "quick and easy, the way people tell a friend, with hardly a pause", wideOfPeople: true,
  noun: ["take", "takes"],
  shot: {
    is: "one take in one place, cut inside with jump cuts and near looks at what the hands are doing, the way a creator edits their own video",
    split: "Split a scene sooner only when the place, the time of day or the clothes change.", splitIf: ["one that moves to another place or time"],
    first: "The first angle has the presenter's face in it, and the product where the shot shows it, since it starts from the picture; a near look at the hands, or at the thing alone, is a later angle and never a shot of its own.",
    alone: "one angle of the video: a few seconds of the presenter talking while their hands do something, or a near look at what the hands are doing while the talk goes on. Open in the middle of a word and a gesture and end before the gesture does. Then jump-cut to the next: the same person and place a moment later, nearer, further off or from one side. Keep it as short as the video model makes, or as long as the words said in it take.",
    beats: "Beats that follow one another in one place are one take, with an angle or two to each.",
  },
  open: {
    idea: "Decide the one thing the presenter is bursting to tell, what it was like before, and the moment the product proves it. Then find what their hands do through all of it. Each place is a take of its own.",
    written: "What is said and what is done happen at once: a line starts with the action written beside it and runs on over the next, never after it has finished. What the hands and the frame do meanwhile is yours: find it in the writer's own things and places.",
  },
  building: [
    "The first angle is the hook: already in the middle of a word and a gesture, the trouble or the product right up at the lens, and the first line starts with it.",
    "The talk and the doing happen at once. In every angle the presenter's hands have a job that belongs to what is being said (twisting the cap off, dragging the old ones out of a drawer, spraying, stirring, doing up a seat belt), and the words carry on over it. No line waits for an action to finish and no action waits for a line. Nobody ever stands, holds the product up and recites.",
    JUMP_CUTS,
    "Every second or third angle looks at what the hands are doing, from their own eyes or from right beside them, while the voice goes on: the thing opened, poured, pressed, worn, working. The viewer has to see it work, on a real body or a real mess, and to see the difference in the same framing as before.",
    "{camera}",
    "{lengths}",
    "Let it be untidy and true: the light that is there, hair in the way, a cap that sticks, a laugh in the middle of a word, a lived-in room behind.",
    LIVES_OF_THEIR_OWN,
    `The talk is one thought running on, the way people tell a friend. It starts with the clip and has hardly a gap in it. A line starts in one angle and carries on over the next one or two. ${TALK_COUNT}`,
    "A new place is a new shot, and the move carries over: out of one door and in at the next, a hand coming over the lens in the car and off it in the kitchen.",
    "End on the last words and a move with the product in it: dropping it in the bag, walking out with it, reaching for the lens to switch off. No smile held for the camera.",
  ],
  firstFrame: {
    ask: "the first frame, caught in the middle of a word and a gesture, and never a pose: how near the presenter is, where in the frame their face and the product are, what each hand is doing, and what is behind them. As near as the first angle, with their face seen.",
    short: "the first frame, caught in the middle of a word and a gesture, with the presenter's face in it",
    picture: "Caught in the middle of a word and a gesture: mouth open, hands busy, the frame a little off level, nobody posing or holding still for the camera.",
    wide: false,
  },
  cameraLike: "held at arm's length, tipping down to her hands",
  example: {
    note: "Her hands never stop for her words, and each line runs on over the near look that follows it.",
    prompt: "Priya, in a narrow utility room, digs odd socks out of a basket and shows the little clips that ended them.", parts: [1, 2, 3, 4], visual: "Priya digs odd socks out of a laundry basket and clips a pair together before it goes in the machine.",
    openState: "Medium close at arm's length and a little off level: Priya's face frame-left, mouth open in the middle of a word, one arm out of frame holding the camera, the other dragging a fistful of odd socks up between her and the lens; a heaped basket and the open machine behind her.", openPeople: ["Priya"],
    angles: [
      { sec: 1.9, size: "medium-close", camera: "held at arm's length, tipping as she digs", action: "Priya drags a fistful of odd socks up into the frame, eyes going from them to the lens", says: "Okay so these eleven socks have no partner. Eleven." },
      { sec: 1.3, size: "close", camera: "swinging down to her hands in the basket", action: "Her fingers snap a small blue clip over two grey socks and toss them at the drum" },
      { sec: 2, size: "medium", camera: "propped on the shelf, a little crooked", action: "Priya leans in and out of frame, clipping and throwing pair after pair", says: "You clip them before they go in, and that's it, that's the whole thing." },
      { sec: 1.4, size: "close", camera: "her own view, pushing in to the glass", action: "The drum turns and a clipped pair tumbles past, still together" },
      { sec: 1.4, size: "medium-close", camera: "back at arm's length, bouncing with her step", action: "She backs out through the door with a lap full of paired socks, elbowing the light off" },
    ],
    cast: ["Priya"], dialogue: [{ who: "Priya", line: "Okay so these eleven socks have no partner. Eleven.", delivery: "quick, a little outraged" }, { who: "Priya", line: "You clip them before they go in, and that's it, that's the whole thing.", delivery: "fast and matter-of-fact, half laughing" }], sound: "socks flying into a metal drum, the machine starting up", purpose: "See the trouble and the fix in one breath",
  },
  review: [
    "An angle where the presenter only talks, holds the product up, smiles or waits: give their hands a job that belongs to what is being said.",
    "A line that waits for an action to finish, or an action that waits for a line: put them in the same angle.",
    "A frame that is locked off or glides, three angles in a row with no near look at the thing in use, or more angles than the seconds hold.",
    "A first angle that is not already in the middle of a word and a gesture, or a last one that holds a pose or a smile.",
  ],
  improve: "the whole take in one to three sentences: who is talking, what their hands are doing all the while, what the viewer sees change, and where. The angles are written beside it and stay as they are. Nobody stands and recites, and nobody poses with the product.",
  motion: "Filmed by hand by the person in it: the frame sways, tips and swings with every step and gesture, and is never locked off, gliding or staged. They talk the whole time while their hands stay busy, with quick looks between the lens and what they are doing.",
  avoid: ["locked-off camera", "posing", "studio lighting"],
  lengths: "An angle lasts about two seconds: one for a near look or a glance, three for a thought. Count them: a take of eight seconds holds about four.",
  camera: HAND_HELD,
  styled: {
    camera: "The frame is drawn as if they held it themselves: near their face and a little crooked, then tipped down at the thing in their hands, then as if it stood on a shelf while both hands work. It does not shake: a new frame, a little nearer or further off, does what the shake would.",
    motion: "They talk the whole time while their hands stay busy, with quick looks between whoever is watching and what they are doing.",
    livelier: "Livelier: the hands stay busy the whole time, and the talk never stops for them.",
    review: [["A frame that is locked off or glides, three angles", "Three angles"]],
  },
  checks: "This take is an ad somebody filmed of themselves, held in a hand and cut with jump cuts. A frame that sways or tips, a cut to the same person a little nearer, a face half out of frame and plain, uneven light are how it is made, never faults. Score motion on life: the presenter talks, and their hands and body do something the whole time. A take where someone stands and recites, or holds the product up and waits, scores under 50.",
  livelier: "Livelier: the hands stay busy the whole time, the talk never stops for them, and the hand-held frame moves with every gesture.",
  still: "for a creator's ad",
};

/** Somebody taking the viewer along through their day. */
export const INFLUENCER_CRAFT: GenreCraft = {
  ...UGC_CRAFT, id: "influencer",
  shot: {
    ...UGC_CRAFT.shot,
    first: "The first angle has the presenter's face in it, since it starts from the picture; what they see, or what their hands are doing, is a later angle and never a shot of its own.",
    alone: "one angle of the video: a few seconds of the presenter on their way or busy with something while they talk, or a look at what they see while the talk goes on. Open in the middle of a step and a word and end before the move does. Then cut on that move to the next. Keep it as short as the video model makes, or as long as the words said in it take.",
  },
  open: {
    idea: "Decide where the day goes, what goes a little wrong in it, and what they cannot stop talking about. Each place is a take of its own, and they arrive in it already busy.",
    written: UGC_CRAFT.open.written,
  },
  building: [
    "The first angle is the middle of something: in the middle of a sentence and a stride, the best or the strangest moment of the day right up at the lens.",
    "They talk as they go. In every angle they are on their way somewhere or busy with something (pulling a jacket on, backing through a door, stirring, carrying, running for it), and the words carry on over it. No line waits for an action to finish and no action waits for a line. Nobody ever stands and tells.",
    JUMP_CUTS,
    "Cut away often while the voice goes on: what they see, their feet, the door, the cup, the thing the day is about, each already in motion when it comes.",
    "{camera}",
    "Each place is a new shot and gets a few quick angles, then the day moves on. Leave a place on a move (out through a door, a turn, a hand over the lens) and arrive in the next on the same one.",
    "{lengths}",
    "Let small things go wrong and stay in: a spill, a wrong turn, a door that will not open.",
    LIVES_OF_THEIR_OWN,
    `The talk is one thought running on, the way people tell a friend. It starts with the clip and has hardly a gap in it. A line starts in one angle and carries on over the next one or two. ${TALK_COUNT}`,
    "End on the move, in the middle of a laugh or a word, with the day still going. No pose, no goodbye.",
  ],
  lengths: "An angle lasts about two seconds: one for a glance or a detail, three for a thought. Count them: a take of six seconds holds about three.",
  example: {
    note: "She is always on her way somewhere, and the second line starts on what she sees.",
    prompt: "Before dawn Ama hurries across the bus depot with a badly leaning cake and belts it into the seat beside her.", parts: [1, 2, 3], visual: "Ama hurries across a dark bus depot with a leaning cake and climbs into her bus.",
    openState: "Medium close at arm's length and a little off level: Ama's face frame-right in the middle of a word, hair wet, breath showing, one arm out of frame holding the camera and a cake tin clamped under the other; rows of dark buses sliding past behind her.", openPeople: ["Ama"],
    angles: [
      { sec: 1.8, size: "medium-close", camera: "held at arm's length, bouncing with her stride", action: "Ama hurries between parked buses, a cake tin under one arm, looking from the lens to where she is going", says: "It's five past five and I've made a mistake." },
      { sec: 1.2, size: "close", camera: "swinging down to the tin", action: "Her thumb lifts the lid; the cake inside leans hard against one wall" },
      { sec: 1.6, size: "wide", camera: "her own view, coming up the steps", action: "The dark bus fills with light row by row as her hand slaps the switches", says: "But nobody on the first run says no to cake. Nobody." },
      { sec: 1.6, size: "medium", camera: "propped on the dashboard, still rocking", action: "She drops into the seat, pulls the belt across the tin beside her and laughs past the lens at the doors hissing open" },
    ],
    cast: ["Ama"], dialogue: [{ who: "Ama", line: "It's five past five and I've made a mistake.", delivery: "breathless, trying not to laugh" }, { who: "Ama", line: "But nobody on the first run says no to cake. Nobody.", delivery: "low and certain, still out of breath" }], sound: "boots on wet concrete, keys, a bus starting", purpose: "Meet her in the middle of trouble of her own making",
  },
  review: [
    "An angle where the presenter only talks, stands, smiles or waits: put them on their way somewhere, or give their hands a job.",
    "A line that waits for an action to finish, or an action that waits for a line: put them in the same angle.",
    "A frame that is locked off or glides, three angles in a row of the presenter's face, a place left without a move that carries into the next, or more angles than the seconds hold.",
    "A first angle that is not already in the middle of a word and a step, or a last one that holds a pose or says goodbye.",
  ],
  improve: "the whole take in one to three sentences: where the presenter is going or what they are busy with, what they talk about meanwhile, what catches their eye, and where. The angles are written beside it and stay as they are. Nobody stands and tells, and nobody poses.",
  motion: "Filmed by hand by the person in it, on the move: the frame sways and swings with every step and is never locked off, gliding or staged. They talk the whole time while they walk or their hands stay busy, with quick looks between the lens and where they are going.",
  checks: "This take is from somebody's own video of their day, held in a hand and cut with jump cuts. A frame that sways or swings, a cut to the same person a little nearer, a face half out of frame and plain, uneven light are how it is made, never faults. Score motion on life: the presenter is on their way somewhere or busy with something the whole time they talk. A take where someone stands and tells, or poses, scores under 50.",
  livelier: "Livelier: always on the way somewhere or busy with something, the talk running on, and the hand-held frame swinging with them.",
  still: "for a vlog",
};

/** A product ad: the camera, the light or the thing itself is travelling in every view. */
export const AD_CRAFT: GenreCraft = {
  id: "commercial", sharesTime: true, angleSec: 1.5, angleLeastSec: 0.8, linePace: EXPLAIN_PACE, runSec: 12, leastTravel: SHOWN_TRAVEL, motionFloor: HARDLY_MOVES, fullSpeed: false, fast: null,
  line: "Commercial: hook within 2 seconds; clean, well-lit frames; the product or person is the clear hero of every shot, and the camera, the light or the thing itself is always travelling; end on the product or the message.",
  noun: ["sequence", "sequences"],
  shot: {
    is: "one sequence in one place and one light, cut between several angles, the way a product film is edited",
    split: "Split a scene sooner only when the place or the light changes.", splitIf: ["one where the place or the light changes"],
    first: "The first angle shows enough of the product to know it by, since the video model learns it from that picture; go right up to a part of it in a later one, which is never a shot of its own.",
    alone: "one angle on the product: one part of it, or one thing it does, with the camera, the light or the thing itself already travelling when it opens and still travelling when it cuts. Keep it as short as the video model makes, and carry the movement on in the next, on another part or another scale.",
    beats: "Beats that share a place and a light are one sequence, with an angle or two to each.",
  },
  open: {
    idea: "Decide the one thing the product does better than anything else, the picture that proves it, and the order people discover it in. Give each place or light its own shot.",
    written: "How it is seen is yours: find what can pour, turn, click, open, shine or fall in the writer's sentences, and what the light and the camera do meanwhile. A voice is heard over the pictures and never holds one up.",
  },
  building: [
    "The product carries every angle: the whole of it, a part of it, or what it does to the world. Where the ad is about somebody, what they are doing with it carries the angle, and they are always doing it.",
    "{camera}",
    "Go nearer than the eye can: the teeth of a gear, the weave, the bubbles, one drop. Then the part, then the whole, then near again. Change the size hard at every cut.",
    "Cut on the movement. A move that starts in one angle goes on in the next in the same direction and at the same speed, on another part or another scale: the turn of a dial becomes the turn of a wrist.",
    "{lengths}",
    "Build it: something near that makes people look, then what it is made of, then what it does, then the whole of it at its best. Each angle shows something the last one did not.",
    "Real matter behaves like itself: liquid has weight and clings, dust hangs and falls, cloth drags, metal rings. The product keeps its shape, its colours and its marks in every angle, and has no part nobody named.",
    "One light for the whole shot: say where it comes from and how it moves. What is behind is plain, dark or soft, with nothing in it that competes.",
    `People are hands, a wrist, a stride, a mouth, unless the writer gives them a face. Then they are turned to what they are doing or to somebody there, never lined up and never facing us, unless they are talking to us. ${LIVES_OF_THEIR_OWN}`,
    "A voice is heard over the pictures and is never seen speaking, unless the writer puts the words in someone's mouth. A line starts over one angle and runs on over the next one or two, at about three words a second, and the last picture has a moment with nobody speaking.",
    "End on the whole product with the light still travelling over it and the camera only just arriving.",
  ],
  firstFrame: {
    ask: "the first frame, with something already travelling in it, and never a thing standing on a table: how near it is, where in the frame the product is and which way it faces, where the light comes from and what it is crossing, and what is pouring, turning, falling or opening. As near as the first angle, with enough of the product to know it by.",
    short: "the first frame, with the light or the thing already on the move and enough of the product to know it by",
    picture: "Caught while something is on the move: light halfway across the surface, or the thing in the middle of turning, pouring, opening or falling, never a product standing still for its picture.",
    wide: false,
  },
  cameraLike: "a finger's width above the steel, gliding right along it",
  example: {
    note: "The turn that starts in the third angle goes on in the fourth on another scale, and something is travelling in every one.",
    prompt: "A brass spinning top on dark walnut: the point, the rings, the lean, and the whole of it spinning on as warm light crosses the table.", parts: [1, 2], visual: "A brass spinning top spins, leans and straightens on a dark walnut table.",
    openState: "Close and low on the walnut: the brass top fills the right half of the frame, already spinning, a hard line of warm light from the left halfway across its rim, dust lifting round the point.", openPeople: [],
    angles: [
      { sec: 1.6, size: "close", camera: "a finger's width above the wood, gliding right with the light", action: "The brass top spins so fast it looks still, a line of light running round its rim" },
      { sec: 0.9, size: "extreme-close", camera: "tipping down over the point", action: "The steel point drills a bright dot into the walnut and dust lifts off it" },
      { sec: 1.7, size: "medium", camera: "coming a quarter of the way round it", action: "The top leans, drifts along the grain and straightens, its shadow swinging under it like a clock hand" },
      { sec: 1.1, size: "extreme-close", camera: "still turning the same way", action: "Fine rings cut in the brass race past with the light sliding down them" },
      { sec: 2.2, size: "wide", camera: "sinking to the table as it arrives", action: "The whole top, alone on the dark wood, spins on while a band of warm light crosses it" },
    ],
    cast: [], sound: "a low hum, metal singing on wood", purpose: "Make a small thing impossible to look away from",
  },
  review: [
    "An angle where the camera, the light and the product are all still: set at least one of them travelling, and better two.",
    "A cut where the movement stops: carry the direction and the speed of the last angle into the next.",
    "Two angles in a row of the same size, an angle that shows nothing new, nothing nearer than the whole product, or more angles than the seconds hold.",
    "A first frame with nothing on the move, a product that changes shape, colour or parts, or an ending where everything stops.",
  ],
  improve: "the whole sequence in one to three sentences: what is seen of the product, what it does, how the light and the camera travel, and where. The angles are written beside it and stay as they are. Nothing in it only stands there.",
  motion: "A product film in which every view is alive: the camera glides, turns or drops, light slides over the surfaces, and things pour, turn, click, open and fall with real weight. The product keeps its exact shape, colours and marks in every angle.",
  avoid: ["static product shot", "changed product"],
  lengths: "An angle lasts about a second and a half. A click, a strike or a splash takes less than one; a long glide takes three. Count them: a shot of six seconds holds about four.",
  camera: "Something travels in every angle, and best two of these three at once: the camera, the light and the thing itself. The camera glides along an edge, comes a quarter of the way round, drops from above, pushes through steam. The light sweeps across metal, slides down glass, comes up behind. The thing pours, spins, clicks, unfolds, splashes, crumbles, closes. Nothing is ever only shown.",
  styled: {
    camera: "Something changes in every angle, and best two things at once: the thing itself pours, spins, clicks, unfolds, splashes or closes, in a few clear steps, and the light crosses it as one bright shape. Nothing is ever only shown.",
    motion: "The thing pours, turns, clicks, opens or falls in every view, and the light on it changes. It keeps its exact shape, colours and marks.",
    livelier: "More happens in every view: the thing pours, turns, opens or falls, and light crosses it.",
  },
  actionAsk: "what happens in it, in one or two sentences: what pours, turns, opens or is crossed by the light, which hand does it if one does, and what that does to the thing",
  checks: "This take is a product film, and is cut like one. Cuts inside the clip, very near views, shallow focus, a camera that glides, drops or comes round the product, and light that sweeps across it are how it is made, never faults. Score motion on whether something travels in every view (the camera, the light or the thing itself) and moves with real weight. A take where the product only stands there scores under 50.",
  livelier: "More movement in every view: the camera travels, light slides across the product, and something pours, turns, opens or falls.",
  still: "for a product ad",
};

/** A product demo: each step from how things are before it to what it changed. */
export const DEMO_CRAFT: GenreCraft = {
  id: "product-demo", sharesTime: true, angleSec: 2, angleLeastSec: 1, linePace: EXPLAIN_PACE, runSec: 12, runsOn: true, leastTravel: SHOWN_TRAVEL, motionFloor: HARDLY_MOVES, fullSpeed: true, fast: null,
  noun: ["step", "steps"],
  shot: {
    is: "one step from its start to its result, cut inside between the hands, the part they work and what it did, the way a good demo is edited",
    split: "Split a scene sooner when it holds more than one step.", splitIf: ["one that holds more than one step"],
    first: "The first angle has the whole product in it, with the hands already on it, since the video model learns it from that picture; a near look at one part is a later angle and never a shot of its own.",
    alone: "one angle on one step: the action being done, or what it changed. The hands are already at work when it opens, and the action is finished before it cuts. Keep it as short as the video model makes, and go to the next nearer on the part being used, or further back to see what it did.",
    beats: "The beats of one step are one shot, with an angle or two to each, and the next step is the next shot.",
  },
  open: {
    idea: "Decide the steps somebody has to see to do it themselves, what each one changes, and the moment that makes them want it. Give each step its own shot.",
    written: "The voice explains while the hands do: a line starts as the action starts and runs on over the next angle, never after it. Which part to go near, and what shows that the step worked, is yours to find in the writer's sentences.",
  },
  building: [
    "Somebody who watches once has to be able to do it. Each step is its own shot: how things are before it, the action, and what it changed, in that order, with nothing skipped and the result seen before the next step starts.",
    "Cut inside a step on the action: wide enough to see the hands, the thing and where it sits; then right up to the part as it is pressed, turned, pulled or clicked; then back far enough to see what that did.",
    "Hands are already on it when an angle opens, and they never rest on it, hover or point. One thing is done in each angle. Name the part it is done to by how it looks (the orange handle, the round hinge).",
    "{camera}",
    "Keep the thing the same way round from angle to angle, with the hands coming in from the same side. Where it has to be turned over, show it turned over.",
    "{lengths}",
    "The voice explains while the hands do. A line starts as the action starts and runs on over the next angle, at about three words a second. It never says what is not on the screen, and no action waits for it.",
    "Open on it already doing the most surprising thing it does, or on the trouble it saves people, with the whole of it seen in the first seconds.",
    "Real use, in a real place, with a real result: the egg slides, the beam reaches the corner, the lid holds upside down. Nothing else moves behind it.",
    "What the hands hold has its real weight, and they keep hold of it in every angle until it is set down.",
    "End on the thing finished with and put to use or away (folded into a pocket, clipped on and riding off), still moving.",
  ],
  firstFrame: {
    ask: "the first frame, with the hands already doing the step, and never the product standing on its own: where in the frame it is and which way round, where the hands come in from and what they have hold of, and what state everything is in before it changes. As near as the first angle, with the whole product in it.",
    short: "the first frame, with the hands already at work and the whole product in it",
    picture: "Caught while the hands are at work on it: fingers already gripping, pressing or pulling the part, nothing set out for display.",
    wide: false,
  },
  cameraLike: "just above the hands, easing in on the hinge",
  example: {
    note: "The action starts with the first word, and the shot ends on what has changed.",
    prompt: "Two hands use a flat yellow lever to lift one side of a bicycle tyre off its rim.", parts: [1, 2], visual: "Hands slide a yellow lever under a bicycle tyre and lift one side of it off the rim.",
    openState: "Medium, just above a wooden bench: a bicycle wheel lies flat across the frame; two hands come in from the bottom, the left steadying the rim, the right already pushing the flat end of a yellow lever under the edge of the tyre.", openPeople: [],
    angles: [
      { sec: 2, size: "medium", camera: "just above the hands, easing in", action: "The right hand drives the flat yellow lever under the edge of the tyre and leans on it", says: "Slide the flat end under the tyre and push down." },
      { sec: 1.2, size: "extreme-close", camera: "level with the rim, moving in along it", action: "The lip of the tyre climbs over the metal rim and pops free" },
      { sec: 2, size: "close", camera: "sliding round with the hand", action: "The lever runs round the rim and the tyre peels off behind it" },
      { sec: 1.6, size: "medium", camera: "rising to take in all of it", action: "One side of the tyre hangs off the wheel, and the hand lifts out the first loop of the inner tube" },
    ],
    cast: [], dialogue: [{ who: "Narrator", line: "Slide the flat end under the tyre and push down.", delivery: "clear and easy, no hurry" }], sound: "rubber creaking, a dull pop, the lever ticking round the rim", purpose: "The step everyone gets stuck on",
  },
  review: [
    "A step that is not seen from its start to its result, or a result that is told and not shown.",
    "Hands that hold, hover or point, an action that waits for the voice, or a voice that says what is not on the screen.",
    "A step with no near look at the part being used, a camera that is locked off or wanders off the thing, or more angles than the seconds hold.",
    "A product that turns round, changes hands or changes shape between two angles with nothing to show it.",
  ],
  improve: "the whole step in one to three sentences: what the hands do to which part, what it changes, and where. The angles are written beside it and stay as they are. The hands never rest, and the result is seen.",
  motion: "Clear, near, hands-on footage: the hands are always at work, and the camera eases in, along and round with them, close and steady. Every action is really finished and its result is seen. The product keeps its exact shape, colours and marks in every angle.",
  avoid: ["idle hands", "changed product"],
  lengths: "An angle lasts about two seconds, so it can be followed; a click, a snap or a flame may take one. Count them: a step of six seconds holds about three.",
  camera: "The camera works with the hands: it eases in as a part is used, slides along as something opens, tips down to look inside, comes round to show the other side, looks from straight above at work done flat on a table. It is close and steady, always on the thing, and never locked off.",
  styled: {
    camera: "Each angle is seen from where the hands work: level with the part as it is used, from straight above at work done flat on a table, from the other side once the thing has been turned over.",
    motion: "The hands are always at work, and every action is really finished and its result is seen. The product keeps its exact shape, colours and marks.",
    livelier: "Show the action really being done, from its start to its result, with the hands never resting.",
    review: [["a camera that is locked off or wanders off the thing", "an angle that wanders off the thing"]],
  },
  actionAsk: "what is done in it, in one or two sentences: which hand, to which part, and what that changes",
  checks: "This take shows how a product is used. Cuts inside the clip, near views of hands and parts, and a camera that eases in and along with them are how it is made, never faults. Score motion on whether each action is really done, from its start to its result, by hands that keep working. A take where hands only hold, hover or point at the product scores under 50.",
  livelier: "Show the action really being done, from its start to its result, with the hands never resting and the camera easing in with them.",
  still: "for a demo",
};
