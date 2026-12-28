import { LIVES_OF_THEIR_OWN, ROOM_TO_HAPPEN } from "./as-if-there.js";
import { FACELESS_CHECK } from "./faces.js";
import type { GenreCraft } from "./genres.js";

/**
 * The kinds of film that are about bodies at full speed: a fight, a chase and sport. Each says, in its own words, how such a
 * film is built, cut, spoken and checked (`GenreCraft`). What they share is that nobody waits for the camera; what they do not is
 * everything else: a fight is won blow by blow, a chase is lost or won by distance, and sport is a wait, a burst and a contact.
 */

/** How long a line takes, said to a planner that counts in words. */
const LINE_COUNT = "A line takes about a second for every four words, or every six characters in a language written without spaces.";

/** How much of a fight goes without a face, and whose face the rest of it is. */
const HIDDEN = "Tell it without their faces. The video model holds a face that is near, alone and nearly still; one that is small, beside another or thrown about comes out as a stranger's. So after the first angle, in about four angles of five, nobody's face is seen: a back and a shoulder with the other one beyond it, hands and a blade, boots digging in, dark shapes against the light, two small figures under something huge. Follow what they do as well as them: the blade on its way, the light crossing the roofs, the gate it goes through, the hole it leaves. Who is who is told by two or three plain marks each, nothing like the other's and the same all through (a white coat, a torn red scarf, the blue light off his fists), and one of them is in every angle he is in.";
const ONE_PERSON = "Each shot is one person's, a fighter's or whoever watches them, and that one's face is the only one seen in it: in the first angle, since the model knows no face but those in the picture it starts from, and at most once more, as an angle of its own, near and alone in the frame, hardly moving while something moves round it (dust, petals, its own hair), for one to two seconds. That is kept for what changes in them: before the heaviest blow, as they understand it, after it. The next shot may be somebody else's.";
const IN_PLAY_FACES = "Keep faces for the wait and for what comes after. The video model holds a face that is near, alone and nearly still; one that is small, beside another or thrown about comes out as a stranger's. So after the first angle, in about three angles of four, nobody's face is seen: laces, gloves, a strapped wrist, a back going past another back, the ball or the bar on its way, bodies dark against the floodlights, the whole of it from above. Everybody is known by the colour they wear and one plain mark, the same in every angle.";
const CHASED = "Tell most of it without their faces. The video model holds a face that is near, alone and nearly still; one that is small, beside another or thrown about comes out as a stranger's. So after the first angle, in about three angles of four, nobody's face is seen: heels on a ledge, a hand that slips, a back with the thing behind it gaining, two shapes on a long roof, the shadow that reaches them first. Everybody is known by one or two plain marks that stay the same (an orange coat, a limp, one white glove), and one of them is in every angle they are in. A face is an angle of its own, near and alone: the glance back, the breath against the wall.";
/** The same where every clip is one view: of the film's shots, and not of the angles in one of them. */
const HIDDEN_SHOTS = "Tell it without their faces. The video model holds a face that is near, alone and nearly still; one that is small, beside another or thrown about comes out as a stranger's. So in about four shots of five nobody's face is seen: a back and a shoulder with the other one beyond it, hands and a blade, boots digging in, dark shapes against the light, two small figures under something huge. Follow what they do as well as them: the blade on its way, the light crossing the roofs, the gate it goes through, the hole it leaves. Who is who is told by two or three plain marks each, nothing like the other's and the same all through (a white coat, a torn red scarf, the blue light off his fists), and one of them is in every shot he is in.";
const ONE_PERSON_SHOTS = "A shot that shows a face shows one person's, a fighter's or that of whoever watches them: near and alone in the frame, hardly moving while something moves round it (dust, petals, its own hair). It is kept for what changes in them: before the heaviest blow, as they understand it, after it.";
const CHASED_SHOTS = "Tell most of it without their faces. The video model holds a face that is near, alone and nearly still; one that is small, beside another or thrown about comes out as a stranger's. So in about three shots of four nobody's face is seen: heels on a ledge, a hand that slips, a back with the thing behind it gaining, two shapes on a long roof, the shadow that reaches them first. Everybody is known by one or two plain marks that stay the same (an orange coat, a limp, one white glove), and one of them is in every shot they are in. A face is a shot of its own, near and alone: the glance back, the breath against the wall.";

/**
 * What a fight is made of. Told to climb and to end each exchange somewhere else, a planner gave one a bank, three houses, a chase over
 * the roofs and a second train in a minute, and none of it was a fight: nothing in it was there because of what came before.
 */
const NOT_A_LIST = `A fight is no list of big events. Every move is there because of the one before it, and nobody is suddenly somewhere else: whoever throws somebody down is seen to come down after them, and whoever is thrown is seen to come back. What breaks breaks where a blow was seen to land, and at that instant. What is said is answered, by a word or by what the other does next: somebody told to stay down does not simply get up, something makes them. ${ROOM_TO_HAPPEN} Fight it out of who the two of them are: one uses his fists and one only opens his hands, one shows off and one says sorry. A move that could be in any film goes. Each of them is winning at least once, and how it is turned round is something one of them sees, hears or works out. No fight is won by one punch out of nowhere: whoever wins has turned it round before and been beaten back, and whoever loses has spent himself on something we saw.`;
/**
 * How big a fight is. Told only how blows are traded, two people who could break a city stood on one spot and hit each other; told
 * that they had the length of a street for it, they were given a street and never left it. What they can do is seen in how far a blow
 * sends somebody and in what it breaks on the way, and the place has to be as big as that. What they fight over does not.
 */
const AT_THEIR_SIZE = "Fight them at the size of what they can do. People who can only do what people can do fight hand to hand, and it hurts. Those who fly, break stone or move faster than the eye never stand on one spot and trade blows. Where nobody says how strong they are, a blow of theirs opens a city block and the heaviest of them a mountain, and they are over the hills before the sound of it comes. So the place is as big as they are, a valley, a coast, the sky up to where it turns black, and one street only where the writer has put them in one. That size is in what their blows do and how fast they are, and never in the story: what they fight over stays something plain between people. One big blow counts for more than five, and it is told in three. The start of it, small: a body coiled for half a second. The blow, over in a blink. And what it did, seen for longest and from furthest away: somebody who goes in at one side of a hill and out at the other, a ring blown open in the sky, the sound that comes long after. Speed is told by what has hardly moved, in the same picture as the two of them: snow hangs in the air while they drive each other through it. Measure it by something of that very place whose time we all know, that starts to fall, tip or break as they leave: they are across the whole city and back, and it has not landed yet. Never the still place alone, or nobody was there; then everything they passed breaks at once. A blow that misses goes on and breaks what is behind, so that everybody knows what it means when somebody does not move out of the way. The stronger of the two does less. Show early what one blow of theirs can do, so that the last one can be measured by it.";
/** Whoever is caught up in it, and what somebody holds up through it. */
const CAUGHT_IN_IT = "Whoever else is there is caught up in it, each in their own way and at their own moment: they run, duck, drag somebody clear, or stand there with a door in their hand. They show how big it is and what there is to lose, and nobody stands in a row and watches. What somebody holds up or shields is on hands we can see for as long as it is held, and never hangs there without them.";
const IN_PLAY_SHOTS = "Keep faces for the wait and for what comes after. The video model holds a face that is near, alone and nearly still; one that is small, beside another or thrown about comes out as a stranger's. So in about three shots of four nobody's face is seen: laces, gloves, a strapped wrist, a back going past another back, the ball or the bar on its way, bodies dark against the floodlights, the whole of it from above. Everybody is known by the colour they wear and one plain mark, the same in every angle.";

/**
 * A fight. Measured on one made well, any six seconds of it move more than 5 and its quietest shots 2 to 3; clips of people
 * posed to talk moved under 2.
 */
const fight = (own: boolean): GenreCraft => ({
  id: own ? "own-fight" : "action", angleSec: 1.7, angleLeastSec: 0.8, linePace: 4, runSec: 15, carriesOn: "a body still in the air, a blow about to land, a form somebody has just taken", leastTravel: { run: 4, alone: 2 }, fullSpeed: true, ...(own ? { of: "action" } : { faces: { most: 0.3, each: 1 }, inOneView: [{ instead: HIDDEN, rule: HIDDEN_SHOTS }, { instead: ONE_PERSON, rule: ONE_PERSON_SHOTS }] }),
  fast: { is: "a fight", with: "with the blows", peak: "the heaviest blow or two", bodies: { feature: "Bodies wind up, drive through each other and are thrown, and hair, cloth and debris follow.", clip: "bodies wind up, hit through and are thrown; hair, cloth and debris follow a moment later." } },
  noun: ["run of action", "runs of action"],
  shot: {
    is: "one run of action in one place, cut between several angles, the way a fight is edited",
    lengths: "about one for every {sec} seconds, the exchanges long and the details short",
    split: "So is one that needs more than {angles} angles to show its blows: cut it in the middle of a move. Otherwise split a scene only when the place changes or someone new arrives.",
    splitIf: ["one where someone new arrives", "one whose blows need more than {angles} angles"],
    first: "The first angle has everyone in the shot in it, since it starts from the picture; a view of the place alone, or of one of them, is a later angle and never a shot of its own.",
    alone: "one angle on one piece of the action. Keep it as short as the video model makes, and cut to the next from another side.",
    beats: "Beats that follow one another in one place are one run of action, with an angle or two to each.",
  },
  open: {
    idea: "Decide what the two sides want, what each exchange costs, and how it ends. Give each run of action its own shot.",
    whole: "What it is about is something plain between people, and there is a choice one of them has to make in the middle of it. Everything before the one big blow leads to it, and it costs somebody something that cannot be taken back.",
    written: "A line is part of that order: it starts after what is written before it has been seen, so an answer to a blow comes once the blow has landed. How it is fought and filmed is yours: a sentence gives what happens and how it ends (\"she blocks three and the fourth connects\"), and the moves, the hits and the damage that get there are yours to choreograph.",
  },
  building: [
    "Somebody is always moving. An angle opens on a body already in motion, or coiled for half a second and then gone in a smear, and cuts away before it has come to rest. Nobody stands facing anybody: where people only talk or arrive, they walk, circle, draw or turn, while cloth, hair and dust stream and the camera travels. Where the writer has someone stand still, everything round them moves, and so does the camera.",
    ...(own ? [
      "Fight it move by move, and never sum it up. While two are in reach of each other, one angle holds three to five linked moves in their order, with no gap between them, and never more: what follows is the next angle. Each says the limb or the weapon, where it goes and how it is met: she drives the point at his chest; he beats it down with his forearm and turns inside it; his elbow takes her jaw; she rides it round and hooks his leg from under him. \"They clash\", \"a devastating strike\" and \"blocks three\" show nobody anything. That angle is a medium one with both bodies filling the height of the frame, lasts two to three and a half seconds, and travels with them. A chase is the same, with what is jumped, smashed or slid under in place of the blows.",
      "Show the hit on the body. The heaviest blow of each exchange is seen where it lands, near enough to fill the frame: the fist in the cheek, the edge through the cloth, the body folding round it and giving way, held for up to a second. One black-and-white frame may flash as it touches. A ring of light, a burst or a puff of dust never stands in for the hit. Cut on the blow: it swings in one angle, and it lands in the picture of the next, from nearer or from the other side, never between the two. Then show what it did, to the body first and then to the place.",
    ] : [
      "Fight it move by move, and never sum it up. While two are in reach of each other, one angle holds three to five linked moves in their order, with no gap between them, and never more: what follows is the next angle. Each says the limb or the weapon, where it goes and how it is met: she drives the point at his chest; he beats it down with his forearm and turns inside it; his elbow takes her jaw; she rides it round and hooks his leg from under him. \"They clash\", \"a devastating strike\" and \"blocks three\" show nobody anything. That angle is a medium one with both bodies filling the height of the frame, seen from where neither face is turned to us (over the shoulder of one of them, from above, from the ground between their feet, side-on against the light). It lasts two to three and a half seconds, and travels with them. A chase is the same, with what is jumped, smashed or slid under in place of the blows.",
      "Show the hit on the body. The heaviest blow of each exchange is seen where it lands, near enough to fill the frame: the fist in the ribs, the edge through the cloth, the body folding round it and giving way, held for up to a second. One black-and-white frame may flash as it touches. A ring of light, a burst or a puff of dust never stands in for the hit. Cut on the blow: it swings in one angle, and it lands in the picture of the next, from nearer or from the other side, never between the two. Then show what it did, to the body first and then to the place.",
      HIDDEN,
      ONE_PERSON,
    ]),
    "Lengths differ, and that is the rhythm. An exchange, or a body thrown across the whole place, takes two to three and a half seconds. An eye, a grip, a hit or a heel digging in takes a second or less. Count them: a shot of ten seconds holds about six. Where more than that happens, the small things share one angle, wide enough to see them all, and the blows never do.",
    ...(own ? [
      "Change the size hard at every cut: extreme-close on an eye, a fist or a heel digging in; medium for the exchange; wide for a leap, a throw or a wreck, with the camera flying beside the body so that it still fills a third of the frame; from straight above; from the ground. Every few angles, for a second, one is wide enough to see where everyone is. A blow or a throw seen as a speck on an empty plain shows nobody anything.",
    ] : [
      "Change the size hard at every cut: extreme-close on an eye, a fist or a heel digging in; medium for the exchange; wide for a leap, a throw or a wreck, with the camera flying beside the body so that it still fills a third of the frame; from straight above; from the ground. Every few angles, for a second, one is wide enough to see where everyone is. Two small figures are for something far bigger than they are (a falling tower, a wave of light, the hole they left): a blow or a throw seen as a speck on an empty plain shows nobody anything.",
    ]),
    "The camera is in the fight and goes with the bodies for the whole of an angle, not only as it starts: it whips after a launch, races beside a charge, swings round a clash, flies back with whoever is thrown, snaps in on an eye, shakes with a hit. Say who it follows and which way. It is still only for a held breath.",
    "Keep one map of the place. Whoever attacks drives the same way across the frame until an angle shows them pass, or thrown past, the other. The fighters are the clearest thing in every picture, light against dark or dark against light, with plain ground or open sky behind them: what fills the place stays far off, and only what a blow throws up comes near.",
    NOT_A_LIST,
    AT_THEIR_SIZE,
    CAUGHT_IN_IT,
    "Climb: most exchanges change who is winning, each costs more than the last (a block, then a broken guard, then a body through a wall), and what breaks stays broken.",
    ...(own ? [
      "Breathe once or twice in the film, for a second or two, just before the heaviest blow or just after it: an eye, a hand closing, dust coming down. A breath has fight on both sides of it. Only the end of the film may stay quiet for longer.",
      `Lines are thrown over the action: said while they circle, clash or fly. No line stops the fight, and none gets an angle of someone standing and talking. A line starts on its speaker in the middle of a move, seen from the side, from behind or from far off, and within a second or so the picture cuts away while the voice carries on: to the face that hears it, a hand closing, a boot digging in, the two of them from above. So a line of more than two seconds has one or two silent angles after it. Where a shot has several angles, no line starts in its first one or its last: it opens on a move, and it ends on one with the end of the voice over it. The voice is done a second before the shot is. ${LINE_COUNT}`,
      "Join the shots as well: where the next one carries on in the same place, this one ends in the middle of a move, and the next goes on with that move: from the very same frame, or a moment later from another side. Never begin in one shot what only happens in a later one.",
    ] : [
      "Breathe about once in ten seconds, for a second or two, just before the heaviest blow or just after it: that one near face, a hand closing, dust coming down. A breath has fight on both sides of it. Only the end of the film may stay quiet for longer.",
      `Lines are thrown over the action: said while they circle, clash or fly. No line stops the fight, and none gets an angle of someone standing and talking. A line starts on its speaker in the middle of a move, seen from the side, from behind or from far off, and within a second or so the picture cuts away while the voice carries on: to a hand closing, a boot digging in, the back of the one who hears it, the two of them from above. So a line of more than two seconds has one or two silent angles after it. Where a shot has several angles, no line starts in its first one or its last: it opens on a move, and it ends on one with the end of the voice over it. The voice is done a second before the shot is. ${LINE_COUNT}`,
      "Join the shots as well. Where the next one goes on from the very same frame, this one ends in the middle of a move and the next goes on with it. Any other starts from a picture that is drawn anew, so nothing is carried over that cut that would have to match: not a blow that is still landing, not a grip, not a face. This one ends on what a move has sent off, with no face in it (a blade spinning away, a shadow racing over the stones, dust rolling up to us), and the next opens somewhere else: on whoever it is coming at, or on what it did, from another side. Where the writer ends a scene on somebody's face, it ends on it, and the next opens on somebody else. Never begin in one shot what only happens in a later one.",
    ]),
    "Give every move its force and its direction (drives a shoulder through the guard; is torn off his feet and skips across the stone). In a close angle, say whose eye, hand or boot it is by what is seen of them (black hair across the eyes, a white sleeve): the video model knows them only from the first picture.",
  ],
  firstFrame: {
    ask: own
      ? "the first frame, caught in the middle of the move the first angle begins with, and never a standing pose: where in the frame each one is, what every body is doing and which hand holds what, and what flies or streams around them. Wide or medium, with everyone in the shot in it, whole, their faces seen."
      : "the first frame, caught in the middle of the move the first angle begins with, and never a standing pose: where in the frame each one is, what every body is doing and which hand holds what, and what flies or streams around them. Wide or medium, with everyone in the shot in it, whole. Whoever's face the shot shows is nearest to us, seen from the side or three quarters, on whoever or whatever they are going for and never on us; everybody else is seen from behind, from the side or further off. Where the shot shows no face, nobody's is seen here either.",
    short: own
      ? "the first frame, caught in the middle of a move, with everyone in the shot in it"
      : "the first frame, caught in the middle of a move, with everyone in the shot in it and the one face the shot shows near enough to know",
    picture: "Caught in the middle of the move, at full speed: every body off balance and driving somewhere, cloth and hair streaming, nobody standing or posed. Nobody has an arm or a hand more than their own picture shows, and what they hold is in one of them.",
    ...(own ? {} : { inDepth: true as const }),
    wide: true,
  },
  actionAsk: "what the bodies do in it, move by move in the order it is seen: a sentence for a look or a leap, three or four short ones for an exchange",
  cameraLike: "close to the ground, whipping right with him",
  example: {
    note: own
      ? "Her line starts over the robot's eye and is still being said while she drops under it."
      : "Her line starts over the robot's eye and is still being said while she drops under it. After the first angle her face is not seen again: the yellow coat is how she is known.",
    prompt: "On the wet rooftop Ines fights her way past the guard dog-robot to the crane, and is thrown through the greenhouse for it.", parts: [1, 2, 3, 4], visual: "Ines fights the guard dog-robot across the wet rooftop and is thrown through the greenhouse.",
    openState: "Ines frame-right in mid-sprint past us, her eyes on the crane, yellow raincoat flying, the wrench in her right hand, one foot off the wet roof; behind her at frame-left the dog-robot is half out of a bursting vent, metal sheets in the air.", openPeople: ["Ines"],
    angles: [
      { sec: 1.3, size: "wide", camera: "low on the wet roof, whipping left with her", action: "Ines is already sprinting; the dog-robot bursts through the vent behind her in a spray of sheet metal", faces: ["Ines"] },
      { sec: 0.9, size: "extreme-close", camera: "snapping in on its red lens", action: "The lens narrows, her yellow raincoat turning to face it, tiny in the glass", says: "You should have stayed on your chain.", faces: [] },
      { sec: 2.9, size: "medium", camera: "racing sideways with them, then swinging round behind her", action: "It leaps at her throat; she drops under it on her knees, water sheeting up, and hooks its hind leg with the wrench; it crashes down, rolls and snaps at her face; she jams a forearm across its jaws and is driven backwards, boots skidding", faces: [] },
      { sec: 0.9, size: "close", camera: "shaking with the hit", action: "The wrench lands in the side of its head: the steel caves in, the red lens bursts, and the head is knocked right round, sparks pouring over her yellow sleeve", faces: [] },
      { sec: 1.8, size: "extreme-wide", camera: "flying back with her the length of the roof", action: "Its tail takes her in the ribs and folds her round it; she is thrown backwards straight through the greenhouse, glass bursting out over the street", faces: [] },
    ],
    cast: ["Ines"], dialogue: [{ who: "Ines", line: "You should have stayed on your chain.", delivery: "through her teeth, out of breath" }], sound: "boots slapping water, tearing metal, glass bursting", purpose: "The way out costs her",
  },
  review: [
    ...(own ? [
      "An angle where anyone stands, poses, waits or only talks: give it a body in motion and a camera that moves with it.",
    ] : [
      "An angle where anyone stands, poses, waits or only talks: give it a body in motion and a camera that moves with it. The one near face it breathes on is no such angle.",
      "A face in the middle of an exchange or a throw, two faces in one angle, or a second person's face in the shot: film it from behind, from above, by the hands or against the light.",
    ]),
    "A blow that lands on nothing: it starts in one angle, hits in the next, and does something to a body or to the place.",
    "Two angles in a row of the same size, a run with no wide angle, a close angle that does not say whose eye, hand or boot it is, or more angles than the seconds hold.",
    "People who fly or break stone, trading blows on one spot or kept in one street that nobody asked for: give them the valley, the coast or the sky, and show from far away what a blow did to it.",
    "A big event that nothing led to, somebody who is suddenly somewhere else, or so many things that none has its time: take one out and let the others happen.",
    "A first frame that is a pose, or that leaves out someone who is in the shot.",
  ],
  improve: "the whole run in one to three sentences: who drives at whom, what it does to them and to the place, and where. The angles are written beside it and stay as they are. Everybody in it is in motion, and nobody stands or poses.",
  motion: "Fast action with real weight: bodies wind up, hit through and are thrown, feet dig in, cloth, dust and debris follow. The camera is in it: it whips, races and shakes with the blows. Nobody stands idle.",
  avoid: [],
  checks: own
    ? "This take is a fight, or other fast action, and is cut like one. Cuts inside the clip, a camera that whips, races, circles or shakes, smears, speed lines, flying debris and black-and-white frames on a hit are how it is made, never faults. Score motion on force: bodies that drive at each other, blows that land and throw someone, action that carries from one angle into the next. A take where people stand, pose or hold still scores under 50."
    : `This take is a fight, or other fast action, and is cut like one. Cuts inside the clip, a camera that whips, races, circles or shakes, smears, speed lines, flying debris and black-and-white frames on a hit are how it is made, never faults. ${FACELESS_CHECK} Score motion on force: bodies that drive at each other, blows that land and throw someone, action that carries from one angle into the next. A take where people stand, pose or hold still scores under 50.`,
  livelier: "Faster and harder: every body keeps moving, blows land and throw people, and the camera moves with them.",
  still: "for a fight",
});
export const ACTION_CRAFT: GenreCraft = fight(false);
const ownFight = fight(true);
/** The same fight with people of somebody's own in it, from their photos or their clips. The film is of their faces, so none is hidden. */
export const OWN_ACTION_CRAFT: GenreCraft = { ...ownFight, example: { ...ownFight.example, angles: ownFight.example.angles.map(({ faces: _faces, ...angle }) => angle) } };

/** A chase, an escape or a rescue: somebody has to get somewhere before something gets them. */
export const CHASE_CRAFT: GenreCraft = {
  id: "chase", sharesTime: true, angleSec: 1.5, angleLeastSec: 0.8, linePace: 4, runSec: 15, carriesOn: "a leap still in the air, a fall, a door somebody has just gone through", leastTravel: { run: 4, alone: 2 }, fullSpeed: true, faces: { most: 0.35 }, inOneView: [{ instead: CHASED, rule: CHASED_SHOTS }],
  fast: { is: "a chase", with: "with them", peak: "the nearest miss", bodies: { feature: "Bodies run, slip, leap and catch themselves, and hair, cloth and whatever breaks fly behind.", clip: "bodies run, slip, leap and catch themselves; hair, cloth and whatever breaks follow a moment later." } },
  noun: ["run of action", "runs of action"],
  shot: {
    is: "one run of action through one place, cut between several angles, the way a chase is edited",
    split: "Split a scene sooner only when the place changes.", splitIf: ["one that moves to another place"],
    first: "The first angle has everyone in the shot in it, since it starts from the picture; a view of the place alone, of one of them, or of what is after them, is a later angle and never a shot of its own.",
    alone: "one angle on one piece of the run. Open in the middle of a stride and end in the middle of one, keep it as short as the video model makes, and cut on the movement to the next, from another side.",
    beats: "Beats that follow one another in one place are one run of action, with an angle or two to each.",
  },
  open: {
    idea: "Decide who has to get where, what is after them or in their way, and how near it comes. Give each stretch of the run its own shot.",
    written: "How it is run and filmed is yours: find the obstacles, the near misses and the cost inside the writer's sentences. A line is gasped or shouted on the move, over what happens around it.",
  },
  building: [
    "Somebody has to get somewhere before something gets them. Show both, and the distance between them, which closes, opens and closes again. Every few angles, one holds both in the same frame.",
    "Nobody stops and nobody poses. An angle opens on a body or a machine already going and cuts away before it has finished. Where the writer has someone stop, their chest heaves, their eyes hunt for the way out, and the camera closes in.",
    "Build it out of what is in the way, each thing worse than the last: the obstacle, the only way through it, what it costs (a cut hand, a lost shoe, a mirror torn off), and straight on to the next. What breaks stays broken.",
    "An angle lasts about a second and a half. A hand slipping or a glance back takes less than one; a leap, or a run down the length of a street, may take three. Let them vary, and count them: a shot of six seconds holds about four.",
    "Change the size hard at every cut: extreme-close on a grip, a heel, an eye in a mirror; medium for the scramble; wide for a jump or a drop, with whoever runs still big enough to know; extreme-wide for how far there is still to go; from above; from the ground as they go over it.",
    CHASED,
    "The camera runs too: at the shoulder, low behind the heels, ahead of them looking back, fixed to the bonnet, hanging over the drop. It jolts with the ground, loses them for a moment and finds them again. It is never still.",
    "Whoever runs and whatever follows go the same way across the frame from angle to angle. They turn only where an angle shows the corner.",
    `${LIVES_OF_THEIR_OWN} They are in the way, or they get out of it.`,
    "Breathe once, for a second or two: pressed to a wall, a hand over a mouth, listening. Then it is found, and it is worse.",
    `Lines are gasped, shouted back or shouted ahead while they run. No line stops the chase. A line starts in one angle and carries on over the next, and the last line of a shot is over a second before the shot is. ${LINE_COUNT}`,
    "Join the shots as well: this one ends in the middle of a stride, a fall or a swerve, and the next goes on with it from the very same frame. Where it cannot, its picture is drawn anew: then this one ends with no face in it, on what is ahead of them or gaining on them, and the next opens on them from another side.",
    "In a close angle, say whose hand, boot or eye it is by what is seen of them (a torn orange sleeve, grey hair over one eye): the video model knows them only from the first picture.",
  ],
  inLife: [
    "It is real life. Bodies are heavy: they slip, scrape, stumble and catch themselves, and do only what a strong, frightened body could. Glass cuts, water drags, a landing hurts. Nobody is thrown through a wall and gets up.",
  ],
  firstFrame: {
    ask: "the first frame, caught in the middle of the run, and never a standing pose: where in the frame each one is, what every body is doing, how near what is after them has come, and what is falling, splashing or flying past. Wide or medium, with everyone in the shot in it, whole. Whoever's face is seen anywhere in the shot can be known by it here, from the side or three quarters, with their eyes on where they are going and never on us; anybody else may be seen from behind.",
    short: "the first frame, caught in the middle of the run, with everyone in the shot in it",
    picture: "Caught in the middle of the run, at full speed: every body off balance and driving forward, clothes and hair dragged back, nobody standing or posed.",
    inDepth: true,
    wide: true,
  },
  cameraLike: "at his shoulder, jolting along with him",
  example: {
    note: "What is after them gets nearer in every angle, and his line is shouted over the last two.",
    prompt: "Emil drags his little brother across a frozen river as the ice breaks up behind them.", parts: [1, 2, 3], visual: "Two brothers run for the far bank as the river ice breaks up behind them.",
    openState: "Emil frame-right at a flat run, his eyes on the far bank past our shoulder, orange coat open, hauling small Jonas along by the hood; behind them at frame-left a long black crack opens across the white ice, water jumping out of it.", openPeople: ["Emil", "Jonas"],
    angles: [
      { sec: 1.5, size: "wide", camera: "ahead of them, backing away fast across the ice", action: "Emil hauls Jonas along by the hood; behind them the ice splits with a long black line that runs after them", faces: ["Emil", "Jonas"] },
      { sec: 0.8, size: "close", camera: "down at their boots, moving with them", action: "A plate of ice tips under Emil's heel and black water slaps over his boot", faces: [] },
      { sec: 1.3, size: "medium", camera: "at his shoulder, jolting", action: "He throws Jonas on to the next plate and jumps after him, landing on one knee, already up", says: "Don't look back. Don't look back!", faces: [] },
      { sec: 1.6, size: "extreme-wide", camera: "high over the river, sliding along with them", action: "Two small figures run for the reeds while the whole white sheet breaks up at their heels", faces: [] },
    ],
    cast: ["Emil", "Jonas"], dialogue: [{ who: "Emil", line: "Don't look back. Don't look back!", delivery: "shouted between breaths" }], sound: "ice cracking like gunshots, water, two people gasping", purpose: "The river nearly has them",
  },
  review: [
    "An angle where anyone stands, waits, poses or only talks: put them back on the move, and the camera with them.",
    "A stretch where nothing is in the way or nothing comes nearer: give it an obstacle and what getting past it costs.",
    "A face that is small, or that is seen while its body is thrown about: film it from behind, from above or by the hands and heels.",
    "Two angles in a row of the same size, a shot with no wide angle, a close angle that does not say whose hand or boot it is, or more angles than the seconds hold.",
    "A first frame that is a pose, or that leaves out someone who is in the shot.",
  ],
  improve: "the whole run in one to three sentences: who is trying to get where, what is after them or in the way, what it costs them, and where. The angles are written beside it and stay as they are. Everybody in it is on the move, and nobody stands or poses.",
  motion: "A real chase at full speed, with real weight: feet slip and dig in, hands grab, chests heave, things break and fall away behind. The camera runs with them, jolts, loses them and finds them again. Nobody stands idle.",
  avoid: ["slow motion", "standing still", "posing"],
  checks: `This take is a chase, an escape or a rescue, and is cut like one. Cuts inside the clip, a camera that runs, jolts, swings or loses someone for a moment, motion blur, spray, dust and flying debris are how it is made, never faults. ${FACELESS_CHECK} Score motion on urgency and weight: people and machines that drive forward, slip, hit and go on, and movement that carries from one angle into the next. A take where people stand, pose or drift scores under 50.`,
  livelier: "Faster and closer: everyone keeps running, things give way around them, and the camera runs with them.",
  still: "for a chase",
};

/** Sport, or any body put to the test the way sport does: the wait, the burst, the contact and what it did. */
export const SPORT_CRAFT: GenreCraft = {
  id: "sport", sharesTime: true, angleSec: 1.5, angleLeastSec: 0.8, linePace: 4, runSec: 15, carriesOn: "a ball in the air, a run at goal, a throw that has just left the hand", leastTravel: { run: 4, alone: 2 }, fullSpeed: true, faces: { most: 0.35 }, inOneView: [{ instead: IN_PLAY_FACES, rule: IN_PLAY_SHOTS }],
  fast: { is: "sport at full speed", with: "with the play", peak: "the contact that settles it", bodies: { feature: "Bodies load, drive off the ground, hit and land, and hair, cloth, turf and spray follow.", clip: "bodies load, drive off the ground, hit and land; hair, cloth, turf and spray follow a moment later." } },
  noun: ["run of play", "runs of play"],
  shot: {
    is: "one run of play in one place, cut between several angles, the way a sports film is edited",
    split: "Split a scene sooner only when the place changes.", splitIf: ["one that moves to another place"],
    first: "The first angle has everyone in the play in it, since it starts from the picture; a view of the ground alone, or of one face or one boot, is a later angle and never a shot of its own.",
    alone: "one angle on one moment of the play. Open in the middle of a stride, a swing or a breath and end in the middle of the next, keep it as short as the video model makes, and cut on the contact to the next angle, from another side.",
    beats: "Beats that follow one another in one place are one run of play, with an angle or two to each.",
  },
  open: {
    idea: "Decide what they are playing for, what stands in the way, and which one moment settles it. Everything before it builds to it. Give each run of play its own shot.",
    written: "A line is part of that order. How it is played and filmed is yours: find the wait, the burst, the contact and the reaction inside the writer's sentences.",
  },
  building: [
    "Build each piece of play as a wait, a burst, the contact and what it did: the breath or the look before it; the first hard step; the moment boot, glove, hand or wheel meets the ball, the body, the bar or the ground; then the net, the crowd, the face, the next stride. Cut on the contact: it starts in one angle and lands in the picture of the next, from nearer or from the other side, never between the two.",
    "Everyone in the play is moving when an angle opens and still moving when it cuts. Nobody lines up for the camera. Where the writer has someone wait (on the blocks, under the bar, on the bench), something in them works: a chest filling, chalk coming off their hands, a heel that will not keep still, and the camera closes in or comes round them.",
    "Real weight. A body loads before it goes, drives off the ground, hits and gives, lands and has to catch itself. Show what the effort does: breath, sweat off a turned head, turf, spray, chalk, a shirt dragged out of shape. Nobody floats, and nothing is easier than it is in life.",
    "One direction of play. Whoever attacks goes the same way across the frame in every angle, and the camera stays on one side of them until an angle shows the play turn. Say who has the ball, the lead or the bar, and where it goes: it is somewhere in nearly every angle.",
    "The camera is where sport is filmed from, and has to work to keep up: low on the touchline racing beside them, behind a shoulder going with them, on the ground as the feet go over, high and wide as the play opens, tight on a long lens that swings to find them. It arrives a little late and catches up. It is still only for the breath before.",
    "Change the size hard at every cut: extreme-close on eyes, laces, knuckles, a heel leaving the ground; medium for the duel; wide enough to read the play, with whoever has the ball still big enough to know. Every few angles, one is wide enough to see who is where.",
    "An angle lasts about a second and a half. The wait, or a run the length of the pitch, may take two or three; a contact takes less than one. Count them: a shot of six seconds holds about four. They get shorter as the moment that settles it comes, and the one after it is longer.",
    IN_PLAY_FACES,
    "The reaction is quick and earned: whoever did it, then whoever it was done to, then the noise round them, each already moving on to the next thing.",
    LIVES_OF_THEIR_OWN,
    "Where it is one athlete alone, the other side is the bar, the clock, the drop or the distance. Show it, and let it win once before it loses.",
    `Words are shouted over the play, or said while a body gets ready (strapping a wrist, pulling a boot tight). Nobody stops the play to talk, and a narrator is heard over it. A line starts in one angle and carries on over the next, and the last line of a shot is over a second before the shot is. ${LINE_COUNT}`,
    "Join the shots as well: this one ends in the middle of a stride, a swing or a flight, and the next goes on with it from the very same frame. Where it cannot, its picture is drawn anew: then this one ends with no face in it, on the ball, the bar or the ground ahead, and the next opens from another side.",
    "Each side wears one plain colour. In a close angle, say whose boot, hand or eye it is by what is seen of them (a red sleeve, a strapped wrist): the video model knows them only from the first picture.",
  ],
  firstFrame: {
    ask: "the first frame, caught in the middle of the play the first angle begins with, and never a line-up or a standing pose: where in the frame each one is, what every body is doing, where the ball or the bar is, and what flies up around them. Wide or medium, with everyone in the play in it, whole. Whoever's face is seen anywhere in the shot can be known by it here, from the side or three quarters, with their eyes on the ball, the bar or whoever they are up against and never on us; anybody else may be seen from behind.",
    short: "the first frame, caught in the middle of the play, with everyone in it",
    picture: "Caught in the middle of the play, at full stretch: weight on one foot or none, muscles loaded, sweat and turf or spray in the air, nobody standing or posed.",
    inDepth: true,
    wide: true,
  },
  cameraLike: "low on the touchline, racing right beside her",
  example: {
    note: "The plant starts in one angle and lands in the next, and the run, the bend and the flight all go the same way.",
    prompt: "Last attempt. Kemi sprints down the runway, plants the pole and clears the bar by the width of her shirt.", parts: [1, 2, 3], visual: "Kemi sprints, plants the pole and clears the bar on her last attempt.",
    openState: "Kemi frame-left at a full sprint to the right, red vest, both hands high on the pole, one spiked foot off the wet runway; the bar and the blue mat small at frame-right.", openPeople: ["Kemi"],
    angles: [
      { sec: 1.6, size: "wide", camera: "low beside the runway, racing right with her", action: "Kemi drives down the runway, knees high, water off every step, the pole's tip dropping", faces: ["Kemi"] },
      { sec: 0.8, size: "extreme-close", camera: "on the ground, shaking with the hit", action: "The tip slams into the metal box and the pole bends like a bow", faces: [] },
      { sec: 1.2, size: "medium", camera: "swinging up with her", action: "She is flung off the ground, legs whipping over her head, her red vest across the frame", faces: [] },
      { sec: 1.6, size: "extreme-wide", camera: "from straight above, turning slowly over the bar", action: "Her back arches over the bar, her vest brushing it, and the bar shakes in its pegs", faces: [] },
      { sec: 1.4, size: "medium", camera: "dropping with her", action: "She falls away with both fists up and her mouth open; above her the bar settles and stays", faces: ["Kemi"] },
    ],
    cast: ["Kemi"], sound: "spikes on wet track, the crack of the pole, a breath, then the crowd", purpose: "The one attempt she has left",
  },
  review: [
    "An angle where anyone stands, lines up, poses or drifts: give the body something to drive against, and the camera something to keep up with.",
    "A contact that lands on nothing, or a play that never builds: the wait, the burst, the contact and what it did, with the contact cut across two angles.",
    "A face that is small, or that is seen while its body is thrown about: film it from behind, from above, or by the feet and hands.",
    "A play that changes direction with nothing to show it turn, a ball nobody can find, a shot with no wide angle, two angles in a row of the same size, or more angles than the seconds hold.",
    "A first frame that is a line-up or a pose, or that leaves out someone who is in the play.",
  ],
  improve: "the whole run of play in one to three sentences: who goes for what, who or what is in the way, the contact and what it does, and where. The angles are written beside it and stay as they are. Everybody in it is in motion, and nobody stands or poses.",
  motion: "Real sport at full speed, with real weight: bodies load, drive off the ground, hit, give and land; sweat, turf, spray and cloth follow a moment later. The camera works to keep up: it races, swings and drops low. Nobody stands idle.",
  avoid: ["slow motion", "standing still", "posing"],
  checks: `This take is sport at full speed, and is cut like it. Cuts inside the clip, a camera that races, swings, drops low, shakes or catches up late, motion blur, sweat, turf and spray are how it is made, never faults. ${FACELESS_CHECK} Score motion on force and truth: bodies that load, drive, hit and land with weight, and a play that carries from one angle into the next. A take where people stand, pose or float scores under 50.`,
  livelier: "Faster and heavier: every body drives, hits and lands with real weight, and the camera races to keep up.",
  still: "for sport",
};
