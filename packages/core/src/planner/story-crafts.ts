import { FELT_FIRST, HELD, LIVES_OF_THEIR_OWN, PAST_SOMETHING, PICKED_UP, ROOM_TO_HAPPEN, TURNED_TO_IT } from "./as-if-there.js";
import { FACELESS_CHECK } from "./faces.js";
import type { CraftExample, GenreCraft } from "./genres.js";

/**
 * How a story is shot (`GenreCraft`): a scene is one shot, cut inside on what people do and see. What holds for any scene is said
 * once, in `scene`; each kind of story says its own pace, its own camera and what it does that the others do not. A drama may
 * stand still and a thriller may wait: what never happens in any of them is a row of views that each begin and end at rest, with
 * everybody waiting for a line.
 */

/** Words a second people say to each other: quicker than a voice that explains, with the breaths in it. */
const SAID_PACE = 3;
/** How far a scene moves: a finished quiet one moved 1.6 from end to end, and 0.9 in its stillest seconds. A clip under these has next to nothing happening in it. */
const SCENE_TRAVEL = { run: 0.7, alone: 0.5 } as const;
/** A take of these is failed for its movement only where the check says that nothing happens in it. */
const HARDLY_MOVES = 50;

type Scene = {
  id: string; angleSec: number;
  /** Its genre in a line, where a shot is a scene and not a view (`GenreCraft.line`). */
  line?: string;
  /** What the camera does, in footage; and in a film that is not filmed, where its style says the rest. */
  camera: string; styledCamera: string;
  /** Its camera stands square in front of what happens and sees all of it, so it is told of no place of its own to look from (`PAST_SOMETHING`). */
  straightOn?: true;
  /** How long its angles last beside each other. */
  lengths: string;
  /**
   * How much of it is told without a face, after a scene's first angle, in words and as the most of its time that may show one
   * (`GenreCraft.faces`). Absent: nothing is asked of faces, and everybody's is in the first picture.
   */
  faces?: { without: string; most: number };
  /** What this kind of story does that the others do not, a rule to a line. */
  own?: readonly string[];
  idea?: string;
  /** How it ends, where that is not on what somebody does about what they found out (`ENDS`). */
  ends?: string;
  example: CraftExample;
  /** What the reading over looks for in it first. */
  looksFor?: string;
  /** The same, told to every clip and to the check, and asked of the next take. */
  motion: string; checks: string; livelier: string; still: string;
  /** `motion` where the shot's own words have the camera travel, for a kind that keeps it still. */
  travelling?: string;
};

/**
 * What makes a story whole. One that stopped at its surprise was felt to have no start and no end: nobody had seen what was wrong
 * before it was explained, and nobody saw what anybody did about it.
 */
const STARTS = "The opening lets us see who they are, what they want and what is in the way, before anybody explains it.";
const ENDS = "A surprise is the middle of a story and never its end: the end is what somebody does because of it, strongest where we are back in the first place with one thing changed.";
const PLANTED = "Whatever the end needs (a thing, a name, something that happened long ago) has been seen or heard early, and one plain thing somebody can hold carries what it is all about, so that no line has to say it. Where there is no time for everything, a scene in the middle goes, and never the start or the end.";
/** What somebody is shown, and everything turns on. Told in words in the middle of a longer clip, it came out as something else. */
const SHOWN = "a picture or a video that the story hangs on";

/** Told to every clip with somebody in it. */
const ALIVE = "Whoever is in it is alive the whole time: hands go on with what they are doing, weight shifts, heads turn, cloth and hair follow, and whoever listens reacts while the other speaks.";
/** How a conversation is shown, and how it is where each person's lips are matched to a voice made apart. */
const TALK = "While somebody speaks, their hands go on with what they were doing. A line starts on whoever says it, in the middle of a move, and runs on over the one who hears it: what a line does to somebody is worth more of the screen than the mouth that says it. No line waits for an action and no action waits for a line. A shot opens and ends on something done, never on a line.";
const TALK_APART = "The voices of this film are made apart, and only one person's lips can be matched to them in a shot. So one person speaks in each shot, all in one go, and whoever answers has the next shot, which opens on them in the middle of a move. While somebody speaks, their hands go on with what they were doing, and theirs is the only mouth that is seen: the line starts on their face, near and with the mouth in sight, and then the picture may go to a hand, to a thing, or to the one who listens from behind. A shot opens and ends on something done, never on a line.";

/** How a scene uses faces, by how much of it goes without one. */
const facesRarely = (without: string) => `Let a face be rare, and it counts. The video model holds one that is near, alone and nearly still; one that is small, turning or beside another comes out as a stranger's. So after the first angle ${without} of a scene is told without one: a hand and what it holds, a back on its way to the door, two shapes against a lit window, the thing they are both looking at, the place once they have gone. Who it is is told by what they wear and carry, one plain mark each (a yellow umbrella, a torn sleeve), and one of them is in every angle they are in. Then the face, near, as something changes in it.`;

/** The same where every clip is one view: of the film's shots, and not of the angles in one of them. */
const facesRarelyInShots = (without: string) => facesRarely(without).replace(`So after the first angle ${without} of a scene is told without one`, `So ${without} of the film's shots are told without one`).replace("one of them is in every angle they are in", "one of them is in every shot they are in");

/** A scene of a story, whatever kind it is, with what its kind says for itself. */
function scene(kind: Scene): GenreCraft {
  const { faces } = kind;
  return {
    id: kind.id, ...(kind.line ? { line: kind.line } : {}), sharesTime: true, angleSec: kind.angleSec, angleLeastSec: 0.8, linePace: SAID_PACE, runSec: 15, runsOn: true, carriesOn: "a door still opening, a hand still reaching, somebody in the middle of a step", leastTravel: SCENE_TRAVEL, motionFloor: HARDLY_MOVES, fullSpeed: false, fast: null,
    wideOfPeople: true, plainFaces: true, linesReviewed: true, ...(faces ? { faces: { most: faces.most }, inOneView: [{ instead: facesRarely(faces.without), rule: facesRarelyInShots(faces.without) }] } : {}),
    ownVoices: { instead: TALK, rule: TALK_APART, splitIf: "one where somebody else speaks" },
    noun: ["scene", "scenes"],
    shot: {
      is: "one scene, in one place and one stretch of time, cut inside between several angles, the way a film is edited",
      lengths: "most of them about {sec} seconds, and no two in a row alike",
      split: `So is one that needs more than {angles} angles. Otherwise split a scene only when the place or the time changes, when somebody arrives who was not there, or for ${SHOWN} (what a phone plays, a photograph, a drawing): that opens a shot of its own, on a hard cut, fills its first frame, and is told in openState exactly as it is seen.`,
      splitIf: ["one that moves to another place or time", "one where somebody arrives who was not there", `one that shows ${SHOWN}`, "one that needs more than {angles} angles"],
      first: "The first angle has everyone who is in the shot in it, since it starts from the picture; a hand, a thing or a view of the place alone is a later angle and never a shot of its own, unless nobody is there or the story hangs on it.",
      alone: "one angle on one thing that happens. It is already happening when the angle opens, and it cuts before anybody has come to rest. Keep it as short as the video model makes, and cut to the next from another side or another size: whoever it happens to, or what it does.",
      beats: "Beats that follow one another in one place are one scene, with an angle or two to each.",
    },
    open: {
      idea: `${kind.idea ?? "Decide who wants what, what is in the way, and what it costs them."} Then find the first image, one that makes somebody who knows nothing want to know, and the last. Every scene changes something, or it goes. Each place, and each stretch of time in it, is a shot of its own.`,
      whole: `${STARTS} ${kind.ends ?? ENDS} ${PLANTED}`,
      written: "Where the writer says how the film looks, how somebody moves or what the camera does, that is how it is. The rest of how it is seen is yours: find in the writer's sentences what everybody's hands are doing, what they look at and what they keep from each other.",
    },
    building: [
      "Come in late and leave early. The first angle opens in the middle of something that is already going on: a hand on the latch, a cup on its way to the floor, somebody half out of a chair. The last cuts away on a move or a look, before anybody has come to rest.",
      "In every angle somebody does something a camera can see, to a thing or to a person, or sees it done and it lands on them. Say who, with which hand, to what, and what that changes. Nobody stands, sits or gazes to show what they feel: give their hands a job, and let them do it too hard, badly, or not at all.",
      ...(faces ? [facesRarely(faces.without)] : []),
      ...(kind.own ?? []),
      ...(faces ? [TURNED_TO_IT] : []),
      `Cut on a move or on a look. ${PICKED_UP} Change the size or the side at every cut.`,
      TALK,
      "{camera}",
      "{lengths}",
      "Asked for one take with no cuts in it, give the shot one angle for all of its time, and let what happens lead the camera from one thing to the next.",
      "Keep one map of the place. Everybody keeps their own side of the frame and looks across it at whoever they are with. Every few angles, one is wide enough to show who is where.",
      LIVES_OF_THEIR_OWN,
      HELD,
      ROOM_TO_HAPPEN,
      `Show less than you know: the hand before the face, the sound before what makes it, what somebody does before why. ${FELT_FIRST}`,
      "The film is one journey and never a row of pictures: what ends a shot starts the next. Somebody leaves the frame on one side and comes into the next shot from the other, still going the same way; a hand lets go here and takes hold there; a look asks something and the next picture answers it; the moon on the water becomes the sun on the same water. Where the story goes to another place or another time, end on what leads there and open on what it led to, with somebody or something of the last shot already in the first frame of the next. Where somebody looks or sets off towards it from afar, that view shows the very place the next shot opens in, by its name and with the same marks. If two shots could change places and nobody would notice, one of them is not joined yet.",
      "The film may come to rest once, in its last image: one that is worth a second look, with something in it still moving.",
    ],
    inLife: ["A face is played in one clear move at a time: a head that turns, eyes that drop, a mouth that closes on a word. Tears, trembling and twitches come out wrong."],
    camera: kind.straightOn ? kind.camera : `${kind.camera} ${PAST_SOMETHING}`, lengths: kind.lengths,
    firstFrame: {
      ask: `the first frame, caught in the middle of what the first angle begins with, and never a pose: where in the frame each one is and which way they face, what each of their hands is doing and which one holds what, and where the light comes from. Wide or medium, with everyone in the shot in it${faces ? ", each turned to what they are doing or to somebody there and never to us, one nearer than the next and never in a row. Whoever's face is seen anywhere in the shot can be known by it here, from the side or three quarters, since the video model is given no other; anybody else may have their back to us." : ", their faces seen."} Where nobody is there, what in it is already moving.`,
      short: "the first frame, caught in the middle of something, with everyone in the shot in it",
      picture: "Caught in the middle of something: hands busy, weight shifting, a look on its way across the frame, nobody posing and nobody looking into the lens. Nobody has a hand more than their own picture shows, and what they hold is in one of them.",
      ...(faces ? { inDepth: true } : {}),
      nobody: "Caught while something in it is already on the move: a door swinging to, steam, rain, dust in the light.",
      wide: true,
    },
    actionAsk: "what happens in it, in one or two sentences: who does what to what, with which hand, and what it changes",
    cameraLike: kind.example.angles[0]!.camera,
    example: kind.example,
    review: [
      ...(kind.looksFor ? [kind.looksFor] : []),
      "An angle where somebody only stands, sits, looks or talks: give their hands something to do that belongs to the scene.",
      "A line that waits for an action, somebody on the screen for the whole of a long line of their own, or somebody spoken to who is never seen.",
      ...(faces ? ["A face that is there out of habit, one that is small or turning, or one the first frame does not show: give the angle to a hand, a back, a thing or the place.", "People set out in a row or turned to us, somebody else in the place who only stands there, or an angle that ends on an empty frame."] : []),
      "Two angles in a row from the same side at the same size, a cut that no move or look carries, a scene with no wide angle, or more angles than the seconds hold.",
      "A first frame that is a pose, a scene that opens before anything happens or goes on after it has, or one that changes nothing.",
    ],
    improve: "the whole scene in one to three sentences: who does what to whom or to what, what it changes, and where. The angles are written beside it and stay as they are. Nobody only stands and feels.",
    motion: `${ALIVE} ${kind.motion}`,
    ...(kind.travelling ? { motionTravelling: `${ALIVE} ${kind.travelling}` } : {}),
    motionAlone: "Something in it is always on the move: light, water, cloth, steam, a thing that swings or settles.",
    styled: {
      camera: kind.styledCamera,
      motion: "Whoever is in it goes on with what they are doing while they speak, and whoever listens reacts.",
      livelier: "Livelier: in every angle somebody does something that can be seen, and whoever listens reacts.",
    },
    avoid: ["posing", "frozen figures"],
    checks: `This take is a scene of a film, cut between angles. Cuts inside the clip, near views of hands and faces, and a listener's face under somebody else's words are how it is made, never faults. ${faces ? `${FACELESS_CHECK} ` : ""}${kind.checks} Score motion on life: what is asked for is really done, and nobody stands waiting for their turn. A take in which people only stand and look scores under 50.`,
    livelier: kind.livelier,
    still: kind.still,
  };
}

const TO_US = new Map<GenreCraft, GenreCraft>();
/** A kind of story, and beside it the same for a film in which somebody talks straight to us: that one is of their face, and it looks at us. */
function story(kind: Scene): GenreCraft {
  const craft = scene(kind), { faces: _faces, ...shown } = kind, open = scene(shown);
  TO_US.set(craft, { ...open, id: `${kind.id}-to-us`, of: kind.id, firstFrame: { ...open.firstFrame, picture: open.firstFrame.picture.replace("and nobody looking into the lens", "and whoever talks to us looking into the lens") } });
  return craft;
}
/** How a kind is shot where somebody in it talks to whoever is watching (`talksToUs`). A kind that is made of that already is as it is. */
export const toUs = (craft: GenreCraft): GenreCraft => TO_US.get(craft) ?? craft;
/** Every one of them, for whoever looks a shot's own record up. */
export const toUsCrafts = (): GenreCraft[] => [...TO_US.values()];

const LINE = { cobbler: ["It squeaks, that's all. It only squeaks.", "Squeaks, does it."], chair: ["He'd say we're doing it wrong.", "We are doing it wrong."], goose: "Will you be wanting breakfast?", sheet: ["You've done this before.", "Never with anybody."], nets: "My mother did three metres an hour. I do five." } as const;

const FILM: Scene = {
  id: "film", angleSec: 2.5, faces: { without: "about half", most: 0.6 },
  camera: "The camera moves for a reason, and most angles have one: with somebody who walks, after a look, a step nearer as it gets harder, back as somebody is left alone. It may stand still where what happens in the frame is the stronger; the people in it are never still.",
  styledCamera: "The picture follows what matters: whoever walks, what somebody looks at, the thing that is about to change.",
  lengths: "Lengths differ, and that is the rhythm. A look, a hand or a thing that falls takes a second; most angles take two or three; one, at the turn of the film, is held longer than is comfortable while something in it still changes. Count them: a shot of ten seconds holds about four.",
  example: {
    note: "The boy's line is said over what she finds, and what the two of them do with it is the scene. After the first angle the only face in it is hers.",
    prompt: "At closing time in a narrow shoe-repair shop, Edda finds a folded note in the hollow heel of a boy's shoe while he hops on one foot at the counter.", parts: [1, 2, 3], visual: "Edda pulls a folded note out of the heel of a small brown shoe while Tomas hops on one foot.",
    openState: "Medium, just inside the shop door: Edda behind the counter frame-right, a small brown shoe upside down in her left hand, the pliers in her right already biting the heel; Tomas frame-left on one foot in a grey sock, both hands on the edge of the counter, looking up at her; one hanging lamp over the two of them, rows of shoes behind.", openPeople: ["Edda", "Tomas"],
    angles: [
      { sec: 2.2, size: "medium", camera: "just inside the door, drifting past the counter towards them", action: "Edda wrenches the heel off the shoe with the pliers in her right hand; Tomas hops to keep his balance and the counter rattles", faces: ["Edda", "Tomas"] },
      { sec: 1.2, size: "close", camera: "tipping down to the leather", action: "A folded square of paper drops out of the hollow heel and lands on its edge", says: LINE.cobbler[0], faces: [] },
      { sec: 1.6, size: "close", camera: "sinking to the floor on his side of the counter", action: "Tomas stops hopping, and his foot in the grey sock comes down on the cold boards and stays there", faces: [] },
      { sec: 2.8, size: "medium", camera: "from behind his shoulder, rising with her eyes", action: "Edda looks at him over her glasses, slides the paper under the till with the pliers and picks up a new heel", says: LINE.cobbler[1], faces: ["Edda"] },
      { sec: 1.4, size: "close", camera: "level with the counter", action: "Her thumb presses the new heel down, twice, hard, and pushes the shoe across to him", faces: [] },
    ],
    cast: ["Edda", "Tomas"], dialogue: [{ who: "Tomas", line: LINE.cobbler[0], delivery: "too fast and too high" }, { who: "Edda", line: LINE.cobbler[1], delivery: "dry, letting it hang" }], sound: "leather creaking, nails rattling in a tin, a bus going past", purpose: "She knows, and she lets him keep it",
  },
  motion: "The camera moves with them, and for a reason.",
  checks: "A held look, or a camera that stands still while somebody in the frame does something, is no fault.",
  livelier: "More life in every angle: people go on with what they are doing while they speak and listen, and the camera moves with them.",
  still: "for a scene of a film",
};
/** Any scene of any film: what a story nobody gave a kind, and a film nobody gave a format, is shot as. */
export const FILM_CRAFT: GenreCraft = story(FILM);
const { faces: _faces, ...ownFilm } = FILM;
/** The same for a film of somebody's own people, whose faces are what it is of. */
export const OWN_FILM_CRAFT: GenreCraft = scene(ownFilm);

/** People and what they do not say. */
export const DRAMA_CRAFT: GenreCraft = story({
  id: "drama", angleSec: 3, faces: { without: "about half", most: 0.6 },
  line: "Drama: medium and wide views of people doing things, and one close one kept for the turning point; soft light from a real source; what somebody feels is shown by what they do with their hands, with a thing or with the space between them, never by a named emotion or tears.",
  camera: "The camera is quiet and never asleep: it comes a step nearer as something gets harder to say, stays on a hand that has stopped, goes with somebody who leaves. It may stand still, and then what happens in the frame is small and exact.",
  styledCamera: "The picture is quiet: each view is from a little nearer as something gets harder to say, and stays with a hand that has stopped.",
  lengths: "Most angles take three or four seconds, so that a small thing is seen to its end; a hand, a key or a look takes one. Once in the film a face is held for five or six while it changes and nobody speaks. Count them: a shot of twelve seconds holds about four.",
  own: ["What matters is what they do not say. It is seen in what somebody does with a thing that belongs to it: the second plate that is laid, the coat that stays on, the light left burning in the hall. Nobody says what they feel, and nobody weeps."],
  looksFor: "A feeling that is told, in a line or on a face, and not in what somebody does with a thing.",
  example: {
    note: "The longest angle is the one where they stop, and nobody says what it is about. His face is never seen: his back says it.",
    prompt: "On a steep stairwell Ines and Paul carry their father's old green armchair down, and neither will be the first to put it down.", parts: [1, 2, 3], visual: "Ines and Paul carry a worn green armchair down a steep stairwell.",
    openState: "Medium, from the landing below: Paul comes down backwards frame-left with the weight of a worn green armchair on his chest, both hands under its seat; above him frame-right Ines grips its back with both hands, one foot already feeling for the next stair; a bare bulb over them.", openPeople: ["Ines", "Paul"],
    angles: [
      { sec: 3, size: "medium", camera: "from the landing below, backing down ahead of them", action: "Paul comes down backwards under the weight of the chair while Ines above him turns it round the post by its back", faces: ["Ines"] },
      { sec: 1.3, size: "close", camera: "still, at the height of the chair's arm", action: "Her left hand slips along the worn armrest and finds the dent an elbow made in it", faces: [] },
      { sec: 4, size: "medium-close", camera: "a step nearer to her", action: "Ines stops, and so the chair stops; she keeps her hand in the dent and looks down over the back of it at him", says: LINE.chair[0], faces: ["Ines"] },
      { sec: 3.2, size: "medium", camera: "from the stairs behind him, standing still", action: "Paul takes the weight on his knee, wipes his neck on his sleeve and nods at the next stair", says: LINE.chair[1], faces: [] },
      { sec: 1.6, size: "close", camera: "going down with it", action: "One wooden foot of the chair comes down on the next stair, and then the other", faces: [] },
    ],
    cast: ["Ines", "Paul"], dialogue: [{ who: "Ines", line: LINE.chair[0], delivery: "plain, a little out of breath" }, { who: "Paul", line: LINE.chair[1], delivery: "low, nearly a laugh" }], sound: "wood knocking on a wall, two people breathing, a radio behind a door", purpose: "They will not say who the chair belonged to",
  },
  motion: "The camera is quiet: it holds, or comes a step nearer.",
  travelling: "The camera moves with them, and for a reason.",
  checks: "This kind is quiet: a camera that stands still, a pause and a long look are how it is told, never faults, as long as something in the frame changes.",
  livelier: "In every angle somebody's hands do something that can be seen, and whoever listens answers it with a move.",
  still: "even for a quiet scene",
});

/** The gag seen whole, and then the face that saw it. */
export const COMEDY_CRAFT: GenreCraft = story({
  id: "comedy", angleSec: 2.4, faces: { without: "a third", most: 0.8 }, straightOn: true,
  line: "Comedy: also a parody, a spoof or a send-up of a soap opera, a drama or an advert, played completely straight and never sincere; bright, even light and frames wide enough for the whole gag; big, clear, physical actions with things; a beat held on whoever saw it; the biggest joke last.",
  camera: "The camera keeps a straight face: it stands still, wide enough for all of the gag, and moves once, quickly, for an entrance or for what is behind the door. It never winks.",
  styledCamera: "The picture keeps a straight face: still, and wide enough for all of the gag.",
  lengths: "A gag is never cut in the middle: the pour, the door and what comes through it, the thing that falls and what it takes with it are one angle, wide enough for all of it. Then cut hard, on the landing, to whoever saw it, and hold that face a second longer than is polite. Everything else is quick. Count them: a shot of ten seconds holds about four.",
  own: ["Everybody means it. Nobody in it knows that it is funny: they are busy, proud or in trouble, and they do the wrong thing with great care. Do it twice the same way, and the third time let it go wrong.", "The last image is the biggest joke of all, and the film stops on it."],
  idea: "Decide what somebody wants far too much, and the plain, solid thing that will not let them have it.",
  ends: "The end is the biggest joke, and it grows out of what we have seen all along.",
  looksFor: "A gag that is cut in the middle, one that nobody is seen to notice, or somebody who plays it for a laugh.",
  example: {
    note: "The whole gag is one wide angle with no cut in it, and the faces come after.",
    prompt: "At the marble desk of a silent grand hotel the manager checks two guests in and does not mention the goose.", parts: [1, 2, 3], visual: "A hotel manager writes at a marble desk while a goose walks along it knocking things off.",
    openState: "Wide and straight on: the manager stands behind a long marble desk writing in a big book with his right hand; two guests with one suitcase stand on the near side, seen from the side; at the frame-left end of the desk a white goose is already stepping past a brass bell that has begun to tip.", openPeople: ["Mr. Albright", "Nora", "Phil"],
    angles: [
      { sec: 3.4, size: "wide", camera: "straight on, standing still", action: "Mr. Albright writes with great care while a white goose walks along the desk and sends a bell, a pen stand and a lamp over the edge, one after another, and stops beside his hand", faces: ["Mr. Albright", "Nora", "Phil"] },
      { sec: 1.7, size: "medium-close", camera: "straight on, standing still", action: "Nora and Phil follow the lamp down with their eyes, and then look up at him", faces: ["Nora", "Phil"] },
      { sec: 2.3, size: "medium", camera: "straight on, standing still", action: "He turns the book round for them with his left hand and slides the pen out of the goose's reach without looking at it", says: LINE.goose, faces: ["Mr. Albright"] },
      { sec: 1.4, size: "close", camera: "one quick push in", action: "The goose has the pen", faces: [] },
    ],
    cast: ["Mr. Albright", "Nora", "Phil"], dialogue: [{ who: "Mr. Albright", line: LINE.goose, delivery: "perfectly polite" }], sound: "a bell rolling on marble, webbed feet, one short honk", purpose: "Nobody will be the first to say it",
  },
  motion: "What people do is big, clear and done in earnest, and the camera stands still for it.",
  travelling: "What people do is big, clear and done in earnest, and the camera goes with them.",
  checks: "This kind plays it straight: a camera that stands still, a wide frame and a reaction held a beat too long are how the joke is told, never faults.",
  livelier: "Bigger and clearer: the whole gag is done in one wide view, and whoever saw it reacts.",
  still: "for a gag",
});

/** A wait, and then something that is over before anybody is sure of it. */
export const THRILLER_CRAFT: GenreCraft = story({
  id: "thriller", angleSec: 3.2, faces: { without: "more than half", most: 0.5 },
  line: "Thriller or horror: slow push-ins and long holds; one hard light and deep shadow; empty space where something could appear; the threat half hidden, and shown late.",
  camera: "The camera creeps. It is always moving, and so slowly that nobody could say when it began: in towards a door, round a back, along a row. It stops dead just before something happens.",
  styledCamera: "Each view is from a little nearer than the last, and in every one of them something small moves; the one just before something happens is dead still.",
  lengths: "Long, long, short. Angles of four or five seconds in which we wait, and then one under a second. Count them: a shot of twelve seconds holds about four.",
  own: [
    "Something small moves where nobody in the film is looking: at the edge of the frame, behind glass, at the dark end of the room. Whoever watches sees it first.",
    "Show the face before what it sees, and the sound before the face. What they are afraid of is seen in pieces, and whole only once: late, and only for a moment.",
    "There is one hard light, and it moves (a torch, a passing car, a bulb on its wire), so that the dark moves too.",
  ],
  idea: "Decide what is wrong in the room, who notices it last, and what it will do to them.",
  looksFor: "An angle in which nothing at all moves, a threat that is seen whole too early, or a wait with no short angle to end it.",
  example: {
    note: "We see the letterbox before she does, and after the long angles the last is short.",
    prompt: "Alone in a dark kitchen Vera rinses one glass and hears a key in the front door. The only other key is on the table.", parts: [1, 2, 3], visual: "Vera rinses a glass in a dark kitchen while the letterbox at the end of the hall lifts.",
    openState: "Medium, from the dark side of the kitchen: Vera at the sink frame-right in a grey cardigan, a glass turning in her right hand under the tap, her face three-quarters to us; past her shoulder frame-left the long black hall and, at its far end, a thin line of street light in the letterbox.", openPeople: ["Vera"],
    angles: [
      { sec: 4.2, size: "medium", camera: "creeping in along the worktop towards her", action: "Vera turns a glass under the running tap; far behind her, at the end of the hall, the letterbox lifts by a finger's width and closes", faces: ["Vera"] },
      { sec: 0.9, size: "close", camera: "level with the table", action: "A key on a red string lies beside the bread, and stirs", faces: [] },
      { sec: 3.8, size: "medium-close", camera: "coming round to her face, so slowly it hardly seems to move", action: "The water runs on over her hand; her eyes go to the table, and then to the black window, where the hall is reflected", faces: ["Vera"] },
      { sec: 3, size: "wide", camera: "low, from the end of the hall, coming nearer", action: "She is small in the lit doorway with the wet glass in her hand, and between us and her the front door swings open", faces: [] },
      { sec: 0.8, size: "extreme-close", camera: "dead still", action: "The glass slips out of her fingers", faces: [] },
    ],
    cast: ["Vera"], sound: "a tap running, a key turning over in a lock, nothing else", purpose: "Somebody has a key, and we have seen where hers is",
  },
  motion: "The camera creeps, and something in the dark is never quite still.",
  checks: "This kind waits: a camera that creeps, a long hold, deep shadow and a thing half seen are how it is told, never faults, as long as something in the frame moves.",
  livelier: "Something moves in every angle: the camera creeps nearer, a light swings, a thing stirs at the edge of the frame.",
  still: "even for a scene that waits",
});

/** How near two people are. */
export const ROMANCE_CRAFT: GenreCraft = story({
  id: "romance", angleSec: 2.8, faces: { without: "about half", most: 0.7 },
  line: "Romance: the two of them in one frame, with little in focus but them, and one close view kept for the look that matters; warm, soft light such as golden hour or lamps; what they feel is carried by what they do together (sharing an umbrella, passing a cup).",
  camera: "The camera drifts with the two of them, round them and a little nearer each time, the way somebody would who does not want to be noticed.",
  styledCamera: "The picture stays with the two of them, and is a little nearer each time.",
  lengths: "Most angles take about three seconds; a look that is given back, or two hands, take one. The angle in which they are nearest is the longest, and nobody speaks in it. Count them: a shot of twelve seconds holds about four or five.",
  own: ["Nearness is the story. In every angle they are a little nearer than in the last or a little further off, and something does it: one umbrella, a bench that is too short, a sleeve that catches. They are in the frame together more often than apart, if only by a shoulder or a hand.", "A look goes one way, and then the other way, and only once, when it matters, both at the same time. A touch is one simple thing (a hand on a sleeve, a hand taken), seen from far enough off to see whose it is."],
  idea: "Decide what brings the two of them near, what keeps them from saying it, and the small thing that gives it away.",
  looksFor: "Two angles in a row in which they are exactly as far apart, or a feeling that is said and not done.",
  example: {
    note: "Every fold brings them nearer, and the look comes after the hands.",
    prompt: "Late in an empty launderette two people who met over the one working dryer fold her enormous sheet together.", parts: [1, 2, 3], visual: "Leila and Sam fold a very large white sheet together in an empty launderette.",
    openState: "Medium, between the machines: Leila frame-left and Sam frame-right each hold two corners of a huge white sheet, leaning back to pull it tight, facing each other across it; one dryer turning behind them, warm light from its door.", openPeople: ["Leila", "Sam"],
    angles: [
      { sec: 2.8, size: "medium", camera: "drifting round the two of them", action: "Leila and Sam lean back and snap the sheet tight between them, and it is far longer than either of them thought", faces: ["Leila", "Sam"] },
      { sec: 1.4, size: "medium-close", camera: "following the cloth", action: "The sheet folds in half and their two hands end up side by side on the top corner; neither moves away", faces: [] },
      { sec: 2.8, size: "medium-close", camera: "over his shoulder, a little nearer", action: "She takes the corner out of his fingers, her eyes on the cloth and then not on the cloth", says: LINE.sheet[0], faces: ["Leila"] },
      { sec: 3.6, size: "medium", camera: "drifting on round them", action: "He steps in to meet her for the next fold, two dark shapes against the bright door of the dryer, and there is only a hand's width of sheet left between them", says: LINE.sheet[1], faces: [] },
    ],
    cast: ["Leila", "Sam"], dialogue: [{ who: "Leila", line: LINE.sheet[0], delivery: "teasing, quieter than she meant" }, { who: "Sam", line: LINE.sheet[1], delivery: "simply, after a breath" }], sound: "a dryer turning, cotton snapping, rain on the window", purpose: "They run out of sheet",
  },
  motion: "The camera drifts with the two of them, a little nearer each time.",
  checks: "This kind is close and gentle: soft light, a drifting camera and two people who hardly speak are how it is told, never faults.",
  livelier: "In every angle something brings them nearer or takes them apart, and the camera drifts with them.",
  still: "even for a gentle scene",
});

/** Real work, found by somebody who is there. */
export const DOCUMENTARY_CRAFT: GenreCraft = story({
  id: "documentary", angleSec: 2.8, faces: { without: "about half", most: 0.6 },
  camera: "The camera is held by somebody who is there, at eye level: it finds a thing a moment late, leans in, shifts round a shoulder to see, and lets people walk out of the frame.",
  styledCamera: "The picture is what somebody who was there would have seen: at eye level, near, and sometimes a moment late.",
  lengths: "A piece of work is seen to its end, in three or four seconds. Between them come hands, tools, faces and the street, a second or two each and all in the middle of something. Count them: a shot of ten seconds holds about four.",
  own: [
    "Nobody acts for the camera. People work, argue, eat and wait for each other, and talk with their mouths full. Nobody looks into the lens unless they are answering it.",
    "What is said and what is seen are two things: a voice starts over one and runs on over the next two or three, and the picture never shows only what the voice says.",
    "What is real is particular: the tape on the handle, the wrong lid, the radio that is always on. Every angle has one such thing in it.",
  ],
  idea: "Decide what somebody does better than anybody else, what it costs them, and the hour of the day at which it shows.",
  ends: "The end is what the work came to, for whoever it was done for or whoever did it.",
  looksFor: "Somebody who poses or does nothing, work that is started and never finished, or a picture that only shows what the voice says.",
  example: {
    note: "Her voice starts over her hands and runs on over the quay, and the picture never waits for it.",
    prompt: "At first light on a stone quay old Marit mends a torn green net faster than the eye can follow, while the boats go out without her.", parts: [1, 2, 3], visual: "Old Marit mends a torn green net on a quay at first light.",
    openState: "Medium close, at her shoulder: Marit sits frame-left on an upturned crate among hills of green net, a flat wooden needle in her right hand halfway through a knot, the torn edge pulled tight over the fingers of her left; behind her frame-right two men are swinging a box down to a boat; grey light off the water.", openPeople: ["Marit"],
    angles: [
      { sec: 3, size: "medium-close", camera: "held at her shoulder, shifting to see past it", action: "Marit's wooden needle goes in and out of the torn net, knot after knot", faces: ["Marit"] },
      { sec: 1.2, size: "extreme-close", camera: "leaning in, a moment late", action: "A split thumb pulls a knot tight and snaps the twine", says: LINE.nets, faces: [] },
      { sec: 2.6, size: "wide", camera: "from the next boat, rocking", action: "She sits among hills of net with a radio on a crate while two men swing a box over her head and she ducks without looking", faces: [] },
      { sec: 2, size: "close", camera: "finding her face as she turns", action: "She laughs at something one of them shouts, the needle between her teeth", faces: ["Marit"] },
    ],
    cast: ["Marit"], dialogue: [{ who: "Marit", line: LINE.nets, delivery: "matter-of-fact, not looking up" }], sound: "gulls, a radio, an engine that will not start", purpose: "What her hands know",
  },
  motion: "The camera is held in a hand by somebody who is there: it leans, shifts and finds things a moment late.",
  checks: "This kind is filmed as things happen: a frame that shifts or finds something late, plain light and people half out of the picture are how it is made, never faults.",
  livelier: "Real work, really done, from its start to its end, with the camera leaning in to see.",
  still: "for a documentary",
});

/** Somebody small in a world that is at work. */
export const WORLD_CRAFT: GenreCraft = story({
  id: "sci-fi", angleSec: 2.8, faces: { without: "more than half", most: 0.5 },
  line: "Sci-fi or fantasy: a wide view that shows how big the world is, and then nearer; the world's design, its colours and its light the same in every view; smooth, gliding moves.",
  camera: "The camera travels through the world: it glides in past something huge to somebody small, rises past them, comes round to show what they are standing in.",
  styledCamera: "One view shows how big the world is by who is standing in it, and the next is near.",
  lengths: "Something huge needs three or four seconds before its size is felt; a switch, an eye or a spark takes one. Count them: a shot of twelve seconds holds about four or five.",
  own: [
    "The world is at work in every angle, and nobody explains it: something turns, drifts, lights up or passes behind.",
    "Each scene shows one new thing about the world, by somebody who uses it, is late for it or is tired of it.",
    "Size is told by a person: somebody in the frame with the vast thing, and something moving between the two. Its design, its colours and its light are the same from shot to shot.",
  ],
  idea: "Decide the one thing that is different about this world, who lives with it, and what they want from it.",
  looksFor: "A view of the world with nobody in it and nothing at work in it, or a thing that is explained and not used.",
  example: {
    note: "Every angle has the world moving in it, and what is new about it is found by her hand. Her face is never needed: the orange harness is how she is known.",
    prompt: "On a rope under a city that hangs in the sky, Oba, who washes its windows, finds one that is warm.", parts: [1, 2, 3], visual: "Oba washes a wall of round windows on a rope under a floating city.",
    openState: "Wide, out in the open air: a wall of a thousand round frosted windows curves away under a floating city; Oba, in an orange harness, swings in from frame-left on a thin rope, the cloth in her right hand already on the glass, her left holding the rope; behind her frame-right a brass airship slides out of the mist.", openPeople: ["Oba"],
    angles: [
      { sec: 3.2, size: "wide", camera: "gliding in from far off, past the slow brass airship", action: "Oba swings on her rope across the wall of round windows while the whole city turns above the mist", faces: [] },
      { sec: 1.2, size: "close", camera: "riding along with the cloth", action: "The cloth in her right hand squeals over the glass and the frost comes off it in one long curl", faces: [] },
      { sec: 2.6, size: "medium", camera: "coming up behind her shoulder", action: "She pulls her left glove off with her teeth and lays the bare hand on one window, and steam runs out from under it", faces: [] },
      { sec: 1, size: "extreme-close", camera: "pushing in to the glass", action: "On the inside, a small hand is laid against hers", faces: [] },
      { sec: 3, size: "extreme-wide", camera: "falling away from her", action: "All round her the other windows light up, one after another, outwards from that one", faces: [] },
    ],
    cast: ["Oba"], sound: "wind in a rope, a low engine, cloth on glass", purpose: "Somebody lives behind the glass",
  },
  motion: "The world is at work behind them, and the camera glides through it.",
  checks: "This kind shows a world: glides, very wide views and things that could not exist are how it is told, never faults, as long as the same things look the same in every angle.",
  livelier: "The world is at work in every angle, and the camera travels through it towards whoever is in it.",
  still: "for a world that is at work",
});
