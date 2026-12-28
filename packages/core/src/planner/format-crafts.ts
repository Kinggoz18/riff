import { LIVES_OF_THEIR_OWN } from "./as-if-there.js";
import type { GenreCraft } from "./genres.js";
import { OWN_FILM_CRAFT } from "./story-crafts.js";

/**
 * The formats that say for themselves how a film is shot (`GenreCraft`): an explainer, whose pictures do what the voice says; a
 * music video, which is cut to its track; and the two that start from photos, which come alive without ever showing what the
 * photo does not.
 */

/** Words a second a voice explains at, so what it says can be followed on the picture. */
const EXPLAIN_PACE = 2.8;
/** A clip that moves less has next to nothing happening in it. */
const SHOWN_TRAVEL = { run: 1.2, alone: 0.8 } as const;
/** A photo that comes alive hardly moves, and must move: a finished clip that only stirred measured 0.3. */
const STIRRED_TRAVEL = { run: 0.4, alone: 0.3 } as const;
/** A take of these is failed for its movement only where the check says that nothing happens in it. */
const HARDLY_MOVES = 50;

/** An explainer: every idea is something that happens on the screen while a voice says it. */
export const EXPLAINER_CRAFT: GenreCraft = {
  id: "explainer", sharesTime: true, angleSec: 2.6, angleLeastSec: 1, linePace: EXPLAIN_PACE, runSec: 14, runsOn: true, leastTravel: SHOWN_TRAVEL, motionFloor: HARDLY_MOVES, fullSpeed: false, fast: null,
  noun: ["idea", "ideas"],
  shot: {
    is: "one idea, seen happening while the voice says it, and cut inside between the whole of it, the part that matters and what that does",
    split: "Split a scene sooner when it holds more than one idea.", splitIf: ["one that holds more than one idea"],
    first: "The first angle shows enough of the thing to know it by, since it starts from the picture; go right inside it in a later one, which is never a shot of its own.",
    alone: "one angle on one idea, with the thing already happening when it opens and something changed when it cuts. Keep it as short as the video model makes, and go to the next nearer in, further on, or back to see what it did.",
    beats: "The beats of one idea are one shot, with an angle or two to each, and the next idea is the next shot.",
  },
  open: {
    idea: "Decide the one question somebody really has, the picture that answers it, and the few steps between them. Find for each something that can be seen to happen. Give each idea its own shot.",
    written: "What is seen is yours: find for each sentence something that happens, and let it happen as the sentence is said. A line starts over one angle and runs on over the next.",
  },
  building: [
    "Every idea is something that happens on the screen: it opens, fills, falls, splits, grows, travels from one place to the next. It is never a picture that stands there while the voice talks. What cannot be seen (heat, money, time, a rule) is given a body that a hand could hold, such as beads, water, coins or string, and keeps that body to the end.",
    "The word and the picture land together. A sentence starts over one angle and runs on over the next one or two, and the picture changes at each new thing the sentence names. The voice never says what is not on the screen, and no picture waits for the voice.",
    "Go from the whole of the thing to the part that matters to what that does: far enough off to know where we are, then right inside as it happens, then back to see what has changed.",
    "{camera}",
    "{lengths}",
    "Keep one way of showing things: the same colour for the same thing and the same way across the frame for what flows, from the first shot to the last.",
    "Put a person or a hand in it wherever one belongs: somebody who is cold, a finger on the switch, a kettle being filled. They are always doing something, and they never explain it.",
    "Open on the question as something strange that is happening (ice on a machine that warms a house). End on the answer at work in somebody's day, still moving.",
  ],
  lengths: "Calm is not still. Most angles last two to three seconds; a spark, a click or a drop takes one. Count them: a shot of ten seconds holds about four.",
  camera: "The camera travels as an eye would that wants to know: along the pipe, through the wall, down into the grain, from what causes a thing to what it causes. It glides and eases and never jerks, and it may hold still while the thing itself changes.",
  styled: {
    camera: "The picture goes where an eye would that wants to know: along the pipe, through the wall, from what causes a thing to what it causes.",
    motion: "What is being explained really happens in the picture, step by step.",
    livelier: "Show the idea happening: something opens, fills, travels or changes in every angle.",
  },
  firstFrame: {
    ask: "the first frame, with the thing already happening, and never a thing standing on its own: how near it is, where in the frame it is, what is moving and which way, whose hand is on it if anybody's, and where the light comes from. As near as the first angle, with enough of the thing to know it by.",
    short: "the first frame, with the thing already happening and enough of it to know it by",
    picture: "Caught while it is happening: something halfway open, full, across or gone, never a thing standing still for its picture.",
    wide: false,
  },
  actionAsk: "what happens in it, in one or two sentences: which part moves, which way, and what that changes",
  cameraLike: "level with the keyhole, travelling in with the key",
  example: {
    note: "The picture does what the sentence says, as it says it.",
    prompt: "Inside a door lock with its side cut away, five little brass pins decide whether a key is the right one.", parts: [1, 2], visual: "A key slides into a lock with its side cut away and five brass pins ride up and down over its teeth.",
    openState: "Close and level with the keyhole: a brass lock with its side cut away fills the frame; from frame-left a hand is already pushing a key in, the first of five small pins standing on its first tooth; warm light from behind the door.", openPeople: [],
    angles: [
      { sec: 2.8, size: "close", camera: "level with the keyhole, travelling in with the key", action: "The key slides in and the five pins ride up and down over its teeth, one after another", says: "Every key is a row of little hills." },
      { sec: 1.3, size: "extreme-close", camera: "stopping at the middle pin", action: "One pin drops into its valley, and its top comes level with a thin bright line" },
      { sec: 2.6, size: "close", camera: "sliding along the row", action: "One by one the five tops settle on the same line", says: "Get all five to stop at one height, and there is nothing left to hold the lock." },
      { sec: 1.9, size: "medium", camera: "drawing back through the door", action: "The whole barrel turns, the bolt slides away and a strip of daylight opens down the edge of the door" },
    ],
    cast: [], dialogue: [{ who: "Narrator", line: "Every key is a row of little hills.", delivery: "warm and easy" }, { who: "Narrator", line: "Get all five to stop at one height, and there is nothing left to hold the lock.", delivery: "clear, a little pleased with it" }], sound: "teeth ticking over pins, a bolt sliding back", purpose: "See why only one key fits",
  },
  review: [
    "A picture that stands there while the voice talks: find what can happen in it, and let it happen.",
    "A voice that says what is not on the screen, an angle that is on for the whole of a long sentence, or one that waits for the voice.",
    "An idea with no near look at the part that matters, or one whose result is told and not shown.",
    "A thing that changes its colour, its shape or the way it flows from one shot to the next, two angles in a row of the same size, or more angles than the seconds hold.",
  ],
  improve: "the whole idea in one to three sentences: what is seen to happen, to which part, what it changes, and where. The angles are written beside it and stay as they are. Nothing in it only stands there.",
  motion: "Clear, calm footage in which something is always really happening: it opens, fills, travels, turns or changes, and is seen to its end. The camera glides with it and never jerks. The same things keep the same shape and colour in every angle.",
  avoid: ["static picture"],
  checks: "This take explains something. Cuts inside the clip, very near views, a thing that is cut open and a calm camera are how it is made, never faults. Score motion on whether what is explained is really seen to happen. A take in which a thing only stands there scores under 50.",
  livelier: "Show the idea happening: something opens, fills, travels or changes in every angle, and the camera glides with it.",
  still: "even for a calm explainer",
};

/** A music video: the track leads, and every cut is a hit. */
export const MUSIC_CRAFT: GenreCraft = {
  id: "music-video", sharesTime: true, angleSec: 1.6, angleLeastSec: 0.6, linePace: 3, runSec: 12, leastTravel: { run: 2.5, alone: 1.5 }, motionFloor: HARDLY_MOVES, fullSpeed: false, fast: null, wideOfPeople: true,
  noun: ["sequence", "sequences"],
  shot: {
    is: "one place, or one idea, of the video, cut inside on the beat, the way a music video is edited",
    lengths: "about one for every {sec} seconds: quicker where the track is loud, longer where it is quiet",
    split: "Split a scene sooner when the place, the clothes or the light change.", splitIf: ["one where the place, the clothes or the light change"],
    first: "The first angle has the performer in it wherever they are in the shot, since it starts from the picture; hands, feet, faces and what is round them are later angles and never a shot of their own.",
    alone: "one angle, a hit or two long: a body in the middle of a move, with the camera moving too. It opens in the move and cuts before it is over. Go to the next on the beat, in another place or from another side.",
    beats: "Beats that share a place are one sequence, with an angle or two to each.",
  },
  open: {
    idea: "Decide the one strange, simple thing this video is, that somebody could tell a friend in a sentence, and how it grows from the first bar to the last. Give each place its own shot, and come back to the best of them.",
    written: "How it is seen is yours: find what moves in the writer's sentences, and let the loud parts of the track have the most of it.",
  },
  building: [
    "The track leads, and every cut is a hit.",
    "{lengths}",
    "The performer has the track in the whole of their body, in every angle they are in: stamping, spinning, riding, playing, throwing their head back. They never stand and look. Nobody is asked to mouth words.",
    "{camera}",
    "Cut on likeness and on movement: a turn that starts on the roof ends in the street, an arm that goes up in one place comes down in another. Change the size hard at every cut.",
    "Each place has one strong picture that belongs to nowhere else: one colour, one light, and one thing happening in it that cannot happen anywhere (rain that falls upwards, a street of open umbrellas).",
    "Asked for one take with no cuts in it, give each place one angle for all of its time, and let the performer lead the camera through it.",
    "What little story there is moves on each time it comes back, for a few seconds at a time, between the performing.",
    LIVES_OF_THEIR_OWN,
    "Build it. The last chorus has the most people, the most light, the quickest cuts, or all three at once.",
    "The last image may be held, with something in it still moving.",
  ],
  lengths: "Where the track is loud an angle lasts about a second; where it is quiet, two or three. Count them: a shot of eight seconds holds about five.",
  camera: "The camera is another dancer: it runs backwards in front of them, circles, drops to the ground, whips away on the beat and lands somewhere else. It holds still only for a held breath in the track.",
  styled: {
    camera: "The picture has the beat in it: each cut falls on a hit, and goes to a new size, a new side or a new place.",
    motion: "Bodies are in the middle of a move whenever they are seen, and the whole body has the track in it.",
    livelier: "More of the track in it: the whole body moves in every angle, and every cut lands on a move.",
  },
  firstFrame: {
    ask: "the first frame, caught in the middle of a move and never a pose: where in the frame the performer is, what their whole body is doing and which hand has hold of what, what else is moving, and the one colour and light of the place. As near as the first angle, with their face seen.",
    short: "the first frame, caught in the middle of a move, with the performer in it",
    picture: "Caught in the middle of a move, with the whole body in it: hair and cloth flying, weight on one foot, nobody posing for the camera.",
    nobody: "Caught while something in it is already on the move, in the one strong light of the place.",
    wide: false,
  },
  actionAsk: "what the body does in it, or what happens to the place, in one or two sentences",
  cameraLike: "running backwards in front of her, low",
  example: {
    note: "It grows from one drum to a whole pool of light, and every angle opens in the middle of a move.",
    prompt: "At night in an empty swimming pool Kezia drums on whatever the pool has left, and the lamps come on with her.", parts: [1, 2, 3], visual: "Kezia drums on upturned buckets at the bottom of an empty swimming pool at night.",
    openState: "Medium, from low on the tiled slope: Kezia comes down it at a run towards us, frame-right, a drumstick in each hand, the right one already up, silver jacket flying open; a row of upturned buckets with rain standing on them frame-left; one blue lamp behind her, everything else dark.", openPeople: ["Kezia"],
    angles: [
      { sec: 1.6, size: "medium", camera: "running backwards in front of her, low", action: "Kezia runs down the tiled slope with both sticks up and skids to a stop at a row of upturned buckets" },
      { sec: 0.8, size: "close", camera: "snapping down with the stick", action: "The first hit, and the rain jumps off the bucket in a ring" },
      { sec: 1.2, size: "wide", camera: "circling her", action: "Both arms going, hair flying, she throws her whole back into it" },
      { sec: 0.8, size: "extreme-close", camera: "shaking with every hit", action: "Water, stick, water, stick" },
      { sec: 1.9, size: "extreme-wide", camera: "flying up and away from her", action: "Round the edge of the pool one bank of lamps after another slams on, a hit to each, until she drums in full light" },
    ],
    cast: ["Kezia"], sound: "the track", purpose: "One person wakes a whole place",
  },
  review: [
    "An angle where the performer stands, looks or poses: put the track into the whole of their body.",
    "A loud part of the track with long angles in it, or a quiet one chopped up.",
    "A cut where the movement stops, two angles in a row of the same size, a place with nothing strange in it, or more angles than the seconds hold.",
    "A video that is as big at its start as at its end.",
  ],
  improve: "the whole sequence in one to three sentences: what the body does, what the place does with it, and where. The angles are written beside it and stay as they are. Nobody stands, looks or poses.",
  motion: "A music video: bodies are in the middle of a move whenever they are seen, hair and cloth follow, and the camera dances with them: it circles, drops, runs ahead and whips away on the beat.",
  motionAlone: "A music video: whatever is in it moves with the track, and the camera moves with it on the beat.",
  avoid: ["standing still", "posing", "lip syncing"],
  checks: "This take is from a music video and is cut on the beat. Quick cuts, whip pans, a camera that circles or shakes, hard light and things that could not happen are how it is made, never faults. Score motion on whether bodies move with their whole weight and something moves in every angle. A take in which the performer stands and looks scores under 50.",
  livelier: "More of the track in it: the whole body moves in every angle, the camera dances with it, and every cut lands on a move.",
  still: "for a music video",
};

/** A photo that comes alive: one view for the whole of a shot, since a photo knows nothing of any other. */
export const PHOTO_CRAFT: GenreCraft = {
  id: "photo-to-life", sharesTime: true, oneView: true, angleSec: 5, angleLeastSec: 2, linePace: 3, runSec: 6, leastTravel: STIRRED_TRAVEL, motionFloor: HARDLY_MOVES, fullSpeed: false, fast: null, plainFaces: true,
  noun: ["moment", "moments"],
  shot: {
    is: "", split: "", splitIf: [], first: "",
    alone: "one moment of the photo, in one view that is never cut: the photo itself, or a little later from nearly the same place. It comes alive at once and stays alive to the end. A photo knows only what it shows, so nothing goes round to a side it does not have.",
    beats: "Each beat is one moment, and a shot of its own.",
  },
  open: {
    idea: "Look at what is in the photo and decide what was about to happen when it was taken. Then let it happen: the smallest thing first, then the people, then the place.",
    written: "Everything the writer says happens to the people and things of the photo, in the photo's own place.",
  },
  building: [
    "The first shot opens on the photo exactly as it is, and before a second has gone something in it moves: hair, a hem, steam, water, an eyelid. Then a breath, and then the gesture that the photo caught half done is finished.",
    "Everything that would move does, a little and at its own speed: cloth, leaves, water, light, breath. Only what is built stands still.",
    "People do one small, whole thing, begun and finished: they finish the step, turn the head, laugh and look down, take the other hand. Nobody waves at the camera or turns into somebody else.",
    "{camera}",
    "Faces, clothes, place and colours stay exactly as the photo has them. A black and white photo stays black and white.",
    "Each later shot goes on from the one before: a little more of the same minute, and never the same gesture twice.",
    "The last one may come to rest, with breath and wind still in it.",
  ],
  camera: "The camera eases: in towards a face, or a little to one side, so that what is near slides past what is far. It never goes so far that it would show what the photo does not.",
  styled: {
    camera: "The picture stays where the photo was taken from, and moves over it a little, if at all.",
    motion: "Everything that would move does, a little: cloth, leaves, water, breath.",
    livelier: "More of it moves, still gently: breath, cloth, water, and one small gesture begun and finished.",
  },
  firstFrame: {
    ask: "the first frame. For the first shot, the photo exactly as it is: who and what is in it and where. For a later one, the same people in the same place a little later, in the middle of the small thing they are doing.",
    short: "the first frame: the photo as it is, or a little later",
    picture: "The same people, clothes, place, light and colours as the photo, a moment later, in the middle of one small natural movement.",
    nobody: "The same place, light and colours as the photo, a moment later, with something in it moving.",
    wide: false,
  },
  actionAsk: "what moves in it, in the order it is seen: the smallest thing first, then who does what",
  cameraLike: "easing in a little and to the left, so that the fence slides past behind him",
  example: {
    note: "",
    prompt: "A boy on a bicycle that is too big for him, one foot on the kerb, a dog with its ears up beside the wheel, in the yellow light of an old print.", parts: [1], visual: "A boy on a bicycle that is too big for him pushes off from the kerb, and a dog runs with him.",
    openState: "The photo as it is: a boy in a white shirt frame-right on a bicycle too big for him, his left foot on the kerb, both hands on the bars; a dog frame-left beside the front wheel with its ears up; a wooden fence behind them, yellow evening light.", openPeople: ["the boy"],
    angles: [{ sec: 5, size: "medium", camera: "easing in a little and to the left, so that the fence slides past behind him", action: "The dog's ear flicks and the wind lifts the boy's shirt; he pushes off from the kerb with his left foot, wobbles, and the dog is already running" }],
    cast: ["the boy"], sound: "a chain ticking, wind in a fence, a bark", purpose: "Finish what the photo began",
  },
  review: [
    "A moment in which nothing moves in the first second, or in which only the camera does.",
    "Somebody or something that is not in the photo, a side of it that the photo does not show, or a face, a dress or a colour that has changed.",
    "A gesture that is begun and not finished, one that is done twice, or a big movement in a small photo.",
  ],
  improve: "the whole moment in one or two sentences: who and what of the photo is seen, and the small thing that begins and is finished. Nothing is added that the photo does not show.",
  motion: "A photograph that has come alive: breath, hair, cloth, leaves and water move gently and believably from the first second, and people do one small natural thing from its start to its end. Faces, clothes, place and colours stay exactly as they are in the photo.",
  motionAlone: "A photograph that has come alive: leaves, water, cloth, smoke and light move gently and believably from the first second. The place and its colours stay exactly as they are in the photo.",
  avoid: ["frozen photo", "changed face"],
  checks: "This take is a photo that has come alive. Small, gentle movement and one steady view are how it is made, never faults. Score motion on whether people and things really move, naturally and from the start. A take that is still a photo, or in which only the camera moves, scores under 50.",
  livelier: "More of it comes alive, still gently: breath, hair, cloth and water move from the first second, and one small gesture is begun and finished.",
  still: "even for a photo that comes alive",
};

/** One new shot between somebody's own clips: a single take, as theirs are, that is already moving when the cut comes and still is when it goes. */
export const BETWEEN_CLIPS_CRAFT: GenreCraft = {
  ...OWN_FILM_CRAFT, id: "between-clips", oneView: true, angleSec: 4, runSec: 8,
  // Its start and its end are in somebody's own clips.
  open: { idea: OWN_FILM_CRAFT.open.idea, written: OWN_FILM_CRAFT.open.written },
  noun: ["take", "takes"],
  shot: {
    is: "", split: "", splitIf: [], first: "",
    alone: "one take that goes between two of somebody's own clips, in one view that is never cut, as theirs are. It is already moving when the cut comes to it, at the pace and in the light of the clip before it, and it is still moving when the cut goes on to the next.",
    beats: "Each beat is one take.",
  },
  building: [
    "It looks as if the same person had filmed it on the same day: the same place, light and people, held the same way.",
    "It opens in the middle of the movement the clip before it ends on, and leaves on one that the clip after it can begin with.",
    "Somebody or something in it does one thing that can be seen. It has begun before the cut comes to it, and it goes on past the cut away.",
    "{camera}",
  ],
  camera: "The camera moves as it does in the clips on either side: held in a hand where theirs is, still where theirs is still.",
  review: ["A take that starts or ends at rest, or that is lit, held or dressed unlike the clips beside it."],
};

/** A film made of somebody's photos: gentle, and always on its way somewhere. */
export const PHOTO_STORY_CRAFT: GenreCraft = {
  id: "photo-story", sharesTime: true, angleSec: 2.8, angleLeastSec: 1, linePace: 3, runSec: 12, leastTravel: { run: 0.8, alone: 0.5 }, motionFloor: HARDLY_MOVES, fullSpeed: false, fast: null, wideOfPeople: true, plainFaces: true,
  noun: ["memory", "memories"],
  shot: {
    is: "one memory, in one place, cut inside between a few gentle angles, the way somebody remembers it",
    split: "Split a scene only when the place or the day changes.", splitIf: ["one that moves to another place or another day"],
    first: "The first angle has everyone who is in the shot in it, with their faces seen, since it starts from the picture; a hand or a thing is a later angle and never a shot of its own.",
    alone: "one angle on one small thing that somebody does. They are already doing it when it opens, and it cuts before they have stopped. Go to the next on a thing that is like it.",
    beats: "Beats that share a place are one memory, with an angle or two to each.",
  },
  open: {
    idea: "Decide what the photos have in common that nobody says, and the one small thing that is carried from the first of them to the last. Give each place its own shot.",
    written: "How it is seen is yours: find the small thing everybody in the photos was doing, and let them do it.",
  },
  building: [
    "The people, things and places of the photos are the whole film: each looks exactly as its photo has it, and every one of them is seen at least once.",
    "They are busy, as people are when nobody is taking their picture: tying, carrying, stirring, painting, running after something. Nobody poses, and nobody looks into the lens.",
    "Cut on what is alike: a hand that waves becomes a flag, a wheel becomes a cup, the same step taken by a child and by an old man. Go from the whole of them to the one small thing in their hands, and back.",
    "{camera}",
    "{lengths}",
    "One small thing is carried through it all (a key, a yellow cup, a tune somebody taps) and means more each time.",
    "Nobody speaks. The last image may be held, with something in it still moving.",
  ],
  lengths: "It is gentle, and it is never still: most angles last about three seconds, a hand or a thing one. Count them: a shot of nine seconds holds three or four.",
  camera: "The camera drifts as a memory does: along with somebody, in towards a hand, away from a door, never fast and never quite at rest.",
  styled: {
    camera: "The picture goes along with somebody, or looks from near at a hand, and is never in a hurry.",
    motion: "Whoever is in it is busy with something small, and goes on with it.",
    livelier: "In every angle somebody is busy with something small that can be seen.",
  },
  firstFrame: {
    ask: "the first frame, caught in the middle of something ordinary and never a pose: where in the frame each one is, what each hand is doing and what it holds, and the light. With everyone in the shot in it, their faces seen.",
    short: "the first frame, caught in the middle of something ordinary, with everyone in the shot in it",
    picture: "Caught in the middle of something ordinary: hands busy, nobody posing and nobody looking into the lens, in the clothes and the light their own picture shows.",
    nobody: "Caught while something in it is already moving: a curtain, a wave, dust in the light.",
    wide: true,
  },
  actionAsk: "what happens in it, in one or two sentences: who does what, with which hand, and what it changes",
  cameraLike: "drifting along the plants with him",
  example: {
    note: "The leak is carried from his can to her cup to a plant, and nobody says a word.",
    prompt: "In a greenhouse an old man waters tomatoes with a can that leaks, and a girl walks backwards beside him catching the leak in a yellow cup.", parts: [1, 2], visual: "An old man waters tomatoes with a leaking can while a girl catches the leak in a cup.",
    openState: "Medium, between two rows of tomato plants: the old man comes down the row frame-right, a dented can swinging in his right hand and a thin stream running from its side on to his shoe; the girl frame-left is already stepping backwards ahead of him with a yellow cup held out in both hands; green light through the glass.", openPeople: ["Wim", "Lotte"],
    angles: [
      { sec: 2.8, size: "medium", camera: "drifting along the plants with him", action: "Wim goes down the row with the can, and a thin stream runs out of its side on to his shoe" },
      { sec: 1.4, size: "close", camera: "at the height of the leak", action: "A yellow cup slides in under the stream and begins to ring" },
      { sec: 2.8, size: "medium", camera: "easing back to show them both", action: "Lotte walks backwards beside him with the cup held out in both hands, and neither of them looks up" },
      { sec: 1.8, size: "close", camera: "tipping down with it", action: "The full cup is emptied over one small dry plant" },
    ],
    cast: ["Wim", "Lotte"], sound: "water ringing in a cup, bees, a pane creaking", purpose: "What he spills, she saves",
  },
  review: [
    "Somebody who poses, looks into the lens or does nothing.",
    "A photo's person, thing or place that is never seen, or one that looks different from its photo.",
    "A cut that nothing carries, a scene with no near look at what the hands are doing, or more angles than the seconds hold.",
  ],
  improve: "the whole memory in one to three sentences: who does what, with what, and where. The angles are written beside it and stay as they are. Nobody poses.",
  motion: "Gentle, ordinary life: hands are busy, cloth, leaves and water move, people walk, carry and turn, and the camera drifts with them. Nobody poses.",
  motionAlone: "Gentle, ordinary life goes on in it: cloth, leaves and water move, a door swings, light crosses the floor, and the camera drifts with it.",
  avoid: ["posing", "frozen figures"],
  checks: "This take is a memory made of somebody's own photos. Gentle movement, soft light and a drifting camera are how it is made, never faults. Score motion on whether people and things really do something ordinary. A take in which people only stand and look scores under 50.",
  livelier: "In every angle somebody is busy with something small that can be seen, and the camera drifts with them.",
  still: "even for a gentle film",
};
